// The two-finger swipe's native half on macOS: a local monitor of scroll
// events that hands each early event of a gesture to JS until JS decides,
// AppKit's swipe tracker once it does, and the end of a tracked gesture.
// Every threshold and decision is JS's; nothing here is tuned.
//
// Calls into JS go through napi_make_callback, which enters Node's context:
// an AppKit callback runs from Chromium's message loop, where none need be
// entered. Only values V8 makes without a context (numbers, booleans,
// BigInts) are created outside it, and nothing JS returns is read: JS writes
// its answer into an ArrayBuffer it handed over at start, read here as
// plain memory once the call is back.

#import <AppKit/AppKit.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>

#include <node_api.h>

namespace {

enum Answer { kPending = 0, kRefuse = 1, kTrack = 2 };

struct Tracked {
  uint64_t token = 0;
  double page = 0;
  int32_t direction = 0;
  double startedAt = 0;
  double maxProgress = 0;
  bool released = false;
};

struct State {
  napi_env env = nullptr;
  napi_ref onCandidate = nullptr;
  napi_ref onEnd = nullptr;
  napi_ref answerBuffer = nullptr;
  napi_async_context async = nullptr;
  // [answer, page, direction, x, y, width, height], which JS writes.
  double* answer = nullptr;
  id monitor = nil;
  double completionAmount = 1;
  double staleSeconds = 10;
  double gesture = 0;
  bool refused = false;
  bool afterSettling = false;
  bool tracking = false;
  Tracked tracked;
  uint64_t nextToken = 1;
};

State state;

bool started() { return state.env != nullptr && state.monitor != nil; }

double now() { return [[NSProcessInfo processInfo] systemUptime]; }

// A JS function's exception is the handler's to catch; one that still
// escapes is cleared here, so the next call into JS is not refused.
void clearException(napi_env env) {
  bool pending = false;

  if (napi_is_exception_pending(env, &pending) == napi_ok && pending) {
    napi_value ignored;
    napi_get_and_clear_last_exception(env, &ignored);
  }
}

bool callJs(napi_ref ref, size_t argc, napi_value* argv) {
  napi_env env = state.env;
  napi_value fn;

  if (env == nullptr || ref == nullptr ||
      napi_get_reference_value(env, ref, &fn) != napi_ok) {
    return false;
  }

  napi_value ignored;

  if (napi_make_callback(env, state.async, fn, fn, argc, argv, &ignored) !=
      napi_ok) {
    clearException(env);
    return false;
  }

  return true;
}

void reportEnd(const Tracked& gesture, bool committed) {
  napi_env env = state.env;

  if (env == nullptr) {
    return;
  }

  napi_handle_scope scope;

  if (napi_open_handle_scope(env, &scope) != napi_ok) {
    return;
  }

  napi_value argv[4];
  napi_create_double(env, gesture.page, &argv[0]);
  napi_create_int32(env, gesture.direction, &argv[1]);
  napi_get_boolean(env, committed, &argv[2]);
  napi_create_double(env, gesture.maxProgress, &argv[3]);

  callJs(state.onEnd, 4, argv);
  napi_close_handle_scope(env, scope);
}

// Ends the tracked gesture as a new one starts or the old is lost: reported
// as not committed unless its release was already reported.
void endTracked() {
  if (!state.tracking) {
    return;
  }

  Tracked last = state.tracked;

  state.tracking = false;
  state.tracked = Tracked{};

  if (last.released) {
    state.afterSettling = true;
  } else {
    reportEnd(last, false);
  }
}

struct Target {
  Answer answer = kPending;
  double page = 0;
  int32_t direction = 0;
};

Target askCandidate(NSEvent* event) {
  napi_env env = state.env;
  Target target;
  napi_handle_scope scope;

  if (napi_open_handle_scope(env, &scope) != napi_ok) {
    return target;
  }

  NSWindow* window = [event window];
  NSView* content = [window contentView];
  NSPoint point = NSZeroPoint;

  if (content != nil) {
    point = [content convertPoint:[event locationInWindow] fromView:nil];

    if (![content isFlipped]) {
      point.y = NSHeight([content bounds]) - point.y;
    }
  }

  napi_value argv[7];
  napi_create_double(env, state.gesture, &argv[0]);
  napi_create_double(env, [event scrollingDeltaX], &argv[1]);
  napi_create_double(env, [event scrollingDeltaY], &argv[2]);
  napi_create_bigint_uint64(
      env, static_cast<uint64_t>(reinterpret_cast<uintptr_t>((__bridge void*)content)),
      &argv[3]);
  napi_create_double(env, point.x, &argv[4]);
  napi_create_double(env, point.y, &argv[5]);
  napi_get_boolean(env, state.afterSettling, &argv[6]);

  // Unwritten, as when the handler threw, it refuses.
  state.answer[0] = kRefuse;

  if (callJs(state.onCandidate, 7, argv)) {
    int answer = static_cast<int>(state.answer[0]);

    target.answer = answer == kPending ? kPending
                    : answer == kTrack ? kTrack
                                       : kRefuse;
    target.page = state.answer[1];
    target.direction = static_cast<int32_t>(state.answer[2]);
  } else {
    target.answer = kRefuse;
  }

  napi_close_handle_scope(env, scope);

  return target;
}

void track(NSEvent* event, const Target& target) {
  uint64_t token = state.nextToken++;

  state.tracking = true;
  state.tracked = Tracked{};
  state.tracked.token = token;
  state.tracked.page = target.page;
  state.tracked.direction = target.direction;
  state.tracked.startedAt = now();

  [event trackSwipeEventWithOptions:NSEventSwipeTrackingLockDirection
           dampenAmountThresholdMin:-1
                                max:1
                       usingHandler:^(CGFloat amount, NSEventPhase phase,
                                      BOOL isComplete, BOOL* stop) {
                         if (!state.tracking || state.tracked.token != token) {
                           *stop = YES;
                           return;
                         }

                         double progress = std::min(1.0, std::fabs(amount));
                         state.tracked.maxProgress =
                             std::max(state.tracked.maxProgress, progress);

                         if (!state.tracked.released &&
                             (phase == NSEventPhaseEnded ||
                              phase == NSEventPhaseCancelled ||
                              isComplete)) {
                           bool committed =
                               phase == NSEventPhaseEnded ||
                               (phase != NSEventPhaseCancelled &&
                                progress >= state.completionAmount);
                           state.tracked.released = true;
                           // A copy, since the end's handler may stop the
                           // addon and clear what it reads.
                           Tracked released = state.tracked;
                           reportEnd(released, committed);
                         }

                         // The end's handler may have stopped or replaced it.
                         if (isComplete && state.tracking &&
                             state.tracked.token == token) {
                           state.tracking = false;
                           state.tracked = Tracked{};
                         }
                       }];
}

NSEvent* handle(NSEvent* event) {
  if (!started()) {
    return event;
  }

  NSEventPhase phase = [event phase];

  if (phase == NSEventPhaseBegan) {
    state.afterSettling = false;
    endTracked();
    state.gesture += 1;
    state.refused = false;

    return event;
  }

  if (state.tracking) {
    if (now() - state.tracked.startedAt <= state.staleSeconds) {
      return nil;
    }

    // Lost: whatever is left of its gesture passes to the page.
    endTracked();
    state.refused = true;

    return event;
  }

  if (state.refused || phase != NSEventPhaseChanged ||
      [event momentumPhase] != NSEventPhaseNone ||
      ![event hasPreciseScrollingDeltas] ||
      ![NSEvent isSwipeTrackingFromScrollEventsEnabled]) {
    return event;
  }

  Target target = askCandidate(event);

  // The answer's handler may have stopped the monitor.
  if (!started()) {
    return event;
  }

  if (target.answer == kRefuse) {
    state.refused = true;
  } else if (target.answer == kTrack) {
    track(event, target);

    return nil;
  }

  return event;
}

void forget() {
  if (state.monitor != nil) {
    [NSEvent removeMonitor:state.monitor];
    state.monitor = nil;
  }

  state.tracking = false;
  state.tracked = Tracked{};
  state.refused = false;
  state.afterSettling = false;
}

void deleteRef(napi_env env, napi_ref& ref) {
  if (ref != nullptr) {
    napi_delete_reference(env, ref);
    ref = nullptr;
  }
}

// Lets go of what start holds of JS; the next start makes it again.
void release() {
  napi_env env = state.env;

  if (env != nullptr) {
    deleteRef(env, state.onCandidate);
    deleteRef(env, state.onEnd);
    deleteRef(env, state.answerBuffer);

    if (state.async != nullptr) {
      napi_async_destroy(env, state.async);
    }
  }

  state.async = nullptr;
  state.answer = nullptr;
  state.env = nullptr;
}

// Node's environment is going: no AppKit callback may call into it after.
void cleanup(void*) {
  forget();
  release();
}

napi_value Stop(napi_env, napi_callback_info) {
  forget();
  release();

  return nullptr;
}

constexpr size_t kAnswerLength = 7;

// start(onCandidate, onEnd, answerBuffer, completionAmount,
// staleTrackingTimeoutMs)
napi_value Start(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value argv[5];
  void* answer = nullptr;
  size_t answerBytes = 0;

  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 5 ||
      napi_get_arraybuffer_info(env, argv[2], &answer, &answerBytes) !=
          napi_ok ||
      answerBytes < kAnswerLength * sizeof(double)) {
    napi_throw_type_error(
        env, nullptr,
        "start takes two functions, an ArrayBuffer of seven doubles and two "
        "numbers");
    return nullptr;
  }

  forget();
  release();

  double staleMs = 0;
  napi_get_value_double(env, argv[3], &state.completionAmount);
  napi_get_value_double(env, argv[4], &staleMs);
  state.staleSeconds = staleMs / 1000;
  state.env = env;
  napi_create_reference(env, argv[0], 1, &state.onCandidate);
  napi_create_reference(env, argv[1], 1, &state.onEnd);
  // Held, so the memory read after each call stays the buffer's.
  napi_create_reference(env, argv[2], 1, &state.answerBuffer);
  state.answer = static_cast<double*>(answer);

  napi_value name;
  napi_create_string_utf8(env, "MeruSwipeGesture", NAPI_AUTO_LENGTH, &name);
  napi_async_init(env, nullptr, name, &state.async);

  state.monitor =
      [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel
                                            handler:^NSEvent*(NSEvent* event) {
                                              return handle(event);
                                            }];

  return nullptr;
}

napi_value IsTrackingEnabled(napi_env env, napi_callback_info) {
  napi_value result;
  napi_get_boolean(env, [NSEvent isSwipeTrackingFromScrollEventsEnabled],
                   &result);

  return result;
}

// hasWindow(handle): whether a window of this app has that content view,
// the bytes Electron's getNativeWindowHandle() gives.
napi_value HasWindow(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  void* data = nullptr;
  size_t length = 0;
  bool found = false;

  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc == 1 &&
      napi_get_buffer_info(env, argv[0], &data, &length) == napi_ok &&
      length == sizeof(void*)) {
    void* handle = nullptr;
    std::memcpy(&handle, data, sizeof(void*));

    for (NSWindow* window in [NSApp windows]) {
      if ((__bridge void*)[window contentView] == handle) {
        found = true;
        break;
      }
    }
  }

  napi_value result;
  napi_get_boolean(env, found, &result);

  return result;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"start", nullptr, Start, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"stop", nullptr, Stop, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"isTrackingEnabled", nullptr, IsTrackingEnabled, nullptr, nullptr,
       nullptr, napi_default, nullptr},
      {"hasWindow", nullptr, HasWindow, nullptr, nullptr, nullptr,
       napi_default, nullptr},
  };

  napi_define_properties(env, exports, 4, properties);
  napi_add_env_cleanup_hook(env, cleanup, nullptr);

  return exports;
}

}  // namespace

NAPI_MODULE(swipe_gesture, Init)
