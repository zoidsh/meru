// The two-finger swipe's native half on macOS: a local monitor of scroll
// events that hands each early event of a gesture to JS until JS decides,
// AppKit's swipe tracker once it does, and the end of a tracked gesture.
// Every threshold and decision is JS's; nothing here is tuned. While a
// swipe is tracked, JS lays out the arrow bubble at each step of AppKit's
// progress and this file only draws it.
//
// Calls into JS go through napi_make_callback, which enters Node's context:
// an AppKit callback runs from Chromium's message loop, where none need be
// entered. Only values V8 makes without a context (numbers, booleans,
// BigInts) are created outside it, and nothing JS returns is read: JS writes
// its answer into an ArrayBuffer it handed over at start, read here as
// plain memory once the call is back.

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>

#include <node_api.h>

// Above the page, yet the pointer still reaches it.
@interface MeruSwipeBubbleView : NSView
@end

@implementation MeruSwipeBubbleView
- (BOOL)isFlipped {
  return YES;
}
- (NSView*)hitTest:(NSPoint)__unused point {
  return nil;
}
@end

namespace {

enum Answer { kPending = 0, kRefuse = 1, kTrack = 2 };

// What JS writes for each step of the bubble: whether it wrote one, then
// the circle's place and look, in the page's top-left-origin points.
enum Layout {
  kPresent = 0,
  kCenterX,
  kCenterY,
  kDiameter,
  kOpacity,
  kChevronHalfHeight,
  kChevronHalfWidth,
  kLineWidth,
  kFill,
  kChevron,
  kShadowOpacity,
  kShadowBlur,
  kFadeOutMs,
  kLayoutLength,
};

struct Tracked {
  uint64_t token = 0;
  double page = 0;
  int32_t direction = 0;
  // The page in its window's content, top-left origin.
  NSRect bounds = NSZeroRect;
  NSView* content = nil;
  double startedAt = 0;
  double maxProgress = 0;
  bool released = false;
};

struct State {
  napi_env env = nullptr;
  napi_ref onCandidate = nullptr;
  napi_ref onEnd = nullptr;
  napi_ref onProgress = nullptr;
  napi_ref answerBuffer = nullptr;
  napi_ref layoutBuffer = nullptr;
  napi_async_context async = nullptr;
  // [answer, page, direction, x, y, width, height], which JS writes.
  double* answer = nullptr;
  double* layout = nullptr;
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

// The one bubble drawn, and one still fading after a committed release.
MeruSwipeBubbleView* bubble = nil;
MeruSwipeBubbleView* fading = nil;
double fadeOutMs = 0;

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

void removeFading() {
  [fading removeFromSuperview];
  fading = nil;
}

void removeBubble() {
  [bubble removeFromSuperview];
  bubble = nil;
}

void removeBubbles() {
  removeBubble();
  removeFading();
}

CGColorRef colorOf(double rgb) {
  auto value = static_cast<uint32_t>(rgb);

  return [NSColor colorWithSRGBRed:((value >> 16) & 0xff) / 255.0
                             green:((value >> 8) & 0xff) / 255.0
                              blue:(value & 0xff) / 255.0
                             alpha:1]
      .CGColor;
}

bool drawable(const double* layout) {
  if (layout == nullptr || layout[kPresent] != 1) {
    return false;
  }

  for (int index = kCenterX; index < kLayoutLength; index++) {
    if (!std::isfinite(layout[index])) {
      return false;
    }
  }

  return layout[kDiameter] > 0;
}

// Draws the bubble over the page `bounds` names in `content`, replacing any
// other; a layout that cannot be drawn removes it instead.
bool drawBubble(NSView* content, NSRect bounds, int32_t direction,
                const double* layout) {
  if (content == nil || [content window] == nil || !drawable(layout)) {
    removeBubbles();
    return false;
  }

  removeFading();

  NSRect frame = bounds;

  if (![content isFlipped]) {
    frame.origin.y = NSHeight([content bounds]) - NSMaxY(bounds);
  }

  if (bubble == nil || [bubble superview] != content) {
    removeBubble();
    bubble = [[MeruSwipeBubbleView alloc] initWithFrame:frame];
    [bubble setWantsLayer:YES];
    [bubble layer].masksToBounds = YES;

    CAShapeLayer* circle = [CAShapeLayer layer];
    [circle addSublayer:[CAShapeLayer layer]];
    [[bubble layer] addSublayer:circle];
    [content addSubview:bubble positioned:NSWindowAbove relativeTo:nil];
  }

  CAShapeLayer* circle = (CAShapeLayer*)[[bubble layer] sublayers].firstObject;
  CAShapeLayer* chevron = (CAShapeLayer*)[circle sublayers].firstObject;
  double diameter = layout[kDiameter];
  double middle = diameter / 2;
  double halfWidth = layout[kChevronHalfWidth];
  double halfHeight = layout[kChevronHalfHeight];
  // Back's "<" points left, Forward's ">" right.
  double point = direction == 0 ? -halfWidth : halfWidth;

  [CATransaction begin];
  [CATransaction setDisableActions:YES];

  [bubble setFrame:frame];

  // Layers of our own render at 1x unless told, which blurs the chevron on
  // Retina; read each time, as the window may have moved to another display.
  CGFloat scale = [[content window] backingScaleFactor];
  circle.contentsScale = scale;
  chevron.contentsScale = scale;

  CGRect square = CGRectMake(0, 0, diameter, diameter);
  CGPathRef round = CGPathCreateWithEllipseInRect(square, nullptr);
  circle.frame = CGRectMake(layout[kCenterX] - middle,
                            layout[kCenterY] - middle, diameter, diameter);
  circle.path = round;
  circle.shadowPath = round;
  CGPathRelease(round);
  circle.fillColor = colorOf(layout[kFill]);
  circle.opacity = static_cast<float>(layout[kOpacity]);
  circle.shadowColor = [NSColor shadowColor].CGColor;
  circle.shadowOpacity = static_cast<float>(layout[kShadowOpacity]);
  circle.shadowRadius = layout[kShadowBlur];
  circle.shadowOffset = CGSizeZero;

  CGMutablePathRef arrow = CGPathCreateMutable();
  CGPathMoveToPoint(arrow, nullptr, middle - point, middle - halfHeight);
  CGPathAddLineToPoint(arrow, nullptr, middle + point, middle);
  CGPathAddLineToPoint(arrow, nullptr, middle - point, middle + halfHeight);
  chevron.frame = square;
  chevron.path = arrow;
  CGPathRelease(arrow);
  chevron.fillColor = nil;
  chevron.strokeColor = colorOf(layout[kChevron]);
  chevron.lineWidth = layout[kLineWidth];
  chevron.lineCap = kCALineCapRound;
  chevron.lineJoin = kCALineJoinRound;

  [CATransaction commit];

  fadeOutMs = layout[kFadeOutMs];

  return true;
}

// A committed release fades the bubble out; it is gone once faded, or
// sooner if another is drawn or the addon stops.
void fadeBubble() {
  if (bubble == nil) {
    return;
  }

  MeruSwipeBubbleView* view = bubble;
  CALayer* circle = [[view layer] sublayers].firstObject;

  bubble = nil;
  removeFading();
  fading = view;

  [CATransaction begin];
  [CATransaction setAnimationDuration:fadeOutMs / 1000];
  [CATransaction setCompletionBlock:^{
    if (fading == view) {
      removeFading();
    }
  }];

  CABasicAnimation* fade = [CABasicAnimation animationWithKeyPath:@"opacity"];
  fade.fromValue = @(circle.opacity);
  fade.toValue = @0;
  fade.duration = fadeOutMs / 1000;
  circle.opacity = 0;
  [circle addAnimation:fade forKey:@"opacity"];

  [CATransaction commit];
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
    removeBubble();
    reportEnd(last, false);
  }
}

struct Target {
  Answer answer = kPending;
  double page = 0;
  int32_t direction = 0;
  NSRect bounds = NSZeroRect;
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
    target.bounds = NSMakeRect(state.answer[3], state.answer[4],
                               state.answer[5], state.answer[6]);
  } else {
    target.answer = kRefuse;
  }

  napi_close_handle_scope(env, scope);

  return target;
}

// Asks JS to lay the bubble out at `progress` and draws what it wrote;
// a call that fails or writes nothing removes the bubble.
void showProgress(uint64_t token, double progress) {
  napi_env env = state.env;
  napi_handle_scope scope;

  if (env == nullptr || napi_open_handle_scope(env, &scope) != napi_ok) {
    removeBubble();
    return;
  }

  napi_value argv[1];
  napi_create_double(env, progress, &argv[0]);
  state.layout[kPresent] = 0;

  bool called = callJs(state.onProgress, 1, argv);

  napi_close_handle_scope(env, scope);

  // The handler may have stopped the addon, which removed the bubble.
  if (!state.tracking || state.tracked.token != token) {
    return;
  }

  if (called) {
    drawBubble(state.tracked.content, state.tracked.bounds,
               state.tracked.direction, state.layout);
  } else {
    removeBubble();
  }
}

void track(NSEvent* event, const Target& target) {
  uint64_t token = state.nextToken++;

  state.tracking = true;
  state.tracked = Tracked{};
  state.tracked.token = token;
  state.tracked.page = target.page;
  state.tracked.direction = target.direction;
  state.tracked.bounds = target.bounds;
  state.tracked.content = [[event window] contentView];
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

                         bool ending = phase == NSEventPhaseEnded ||
                                       phase == NSEventPhaseCancelled ||
                                       isComplete;

                         if (!state.tracked.released && !ending) {
                           showProgress(token, progress);

                           if (!state.tracking ||
                               state.tracked.token != token) {
                             *stop = YES;
                             return;
                           }
                         }

                         if (!state.tracked.released && ending) {
                           bool committed =
                               phase == NSEventPhaseEnded ||
                               (phase != NSEventPhaseCancelled &&
                                progress >= state.completionAmount);
                           state.tracked.released = true;

                           if (committed) {
                             fadeBubble();
                           } else {
                             removeBubble();
                           }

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

  removeBubbles();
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
    deleteRef(env, state.onProgress);
    deleteRef(env, state.answerBuffer);
    deleteRef(env, state.layoutBuffer);

    if (state.async != nullptr) {
      napi_async_destroy(env, state.async);
    }
  }

  state.async = nullptr;
  state.answer = nullptr;
  state.layout = nullptr;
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

bool doublesOf(napi_env env, napi_value buffer, size_t length,
               double** into) {
  void* data = nullptr;
  size_t bytes = 0;

  if (napi_get_arraybuffer_info(env, buffer, &data, &bytes) != napi_ok ||
      bytes < length * sizeof(double)) {
    return false;
  }

  *into = static_cast<double*>(data);

  return true;
}

// start(onCandidate, onEnd, onProgress, answerBuffer, layoutBuffer,
// completionAmount, staleTrackingTimeoutMs)
napi_value Start(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value argv[7];
  double* answer = nullptr;
  double* layout = nullptr;

  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc < 7 || !doublesOf(env, argv[3], kAnswerLength, &answer) ||
      !doublesOf(env, argv[4], kLayoutLength, &layout)) {
    napi_throw_type_error(
        env, nullptr,
        "start takes three functions, ArrayBuffers of seven and thirteen "
        "doubles and two numbers");
    return nullptr;
  }

  forget();
  release();

  double staleMs = 0;
  napi_get_value_double(env, argv[5], &state.completionAmount);
  napi_get_value_double(env, argv[6], &staleMs);
  state.staleSeconds = staleMs / 1000;
  state.env = env;
  napi_create_reference(env, argv[0], 1, &state.onCandidate);
  napi_create_reference(env, argv[1], 1, &state.onEnd);
  napi_create_reference(env, argv[2], 1, &state.onProgress);
  // Held, so the memory read after each call stays the buffers'.
  napi_create_reference(env, argv[3], 1, &state.answerBuffer);
  napi_create_reference(env, argv[4], 1, &state.layoutBuffer);
  state.answer = answer;
  state.layout = layout;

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

// The content view of this app's window that a handle names, the bytes
// Electron's getNativeWindowHandle() gives.
NSView* contentOf(napi_env env, napi_value buffer) {
  void* data = nullptr;
  size_t length = 0;

  if (napi_get_buffer_info(env, buffer, &data, &length) != napi_ok ||
      length != sizeof(void*)) {
    return nil;
  }

  void* handle = nullptr;
  std::memcpy(&handle, data, sizeof(void*));

  for (NSWindow* window in [NSApp windows]) {
    if ((__bridge void*)[window contentView] == handle) {
      return [window contentView];
    }
  }

  return nil;
}

// hasWindow(handle): whether a window of this app has that content view.
napi_value HasWindow(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];

  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  napi_value result;
  napi_get_boolean(env, argc == 1 && contentOf(env, argv[0]) != nil, &result);

  return result;
}

// previewBubble(handle, x, y, width, height, direction, layoutBuffer): draws
// the bubble as a swipe over that page would, until hideBubble or a swipe;
// whether it found the window and drew.
napi_value PreviewBubble(napi_env env, napi_callback_info info) {
  size_t argc = 7;
  napi_value argv[7];
  double bounds[4] = {0, 0, 0, 0};
  int32_t direction = 0;
  double* layout = nullptr;
  bool drawn = false;

  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  if (argc == 7 && napi_get_value_int32(env, argv[5], &direction) == napi_ok &&
      doublesOf(env, argv[6], kLayoutLength, &layout)) {
    for (int index = 0; index < 4; index++) {
      napi_get_value_double(env, argv[index + 1], &bounds[index]);
    }

    drawn = drawBubble(contentOf(env, argv[0]),
                       NSMakeRect(bounds[0], bounds[1], bounds[2], bounds[3]),
                       direction, layout);
  }

  napi_value result;
  napi_get_boolean(env, drawn, &result);

  return result;
}

napi_value HideBubble(napi_env, napi_callback_info) {
  removeBubbles();

  return nullptr;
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
      {"previewBubble", nullptr, PreviewBubble, nullptr, nullptr, nullptr,
       napi_default, nullptr},
      {"hideBubble", nullptr, HideBubble, nullptr, nullptr, nullptr,
       napi_default, nullptr},
  };

  napi_define_properties(env, exports, 6, properties);
  napi_add_env_cleanup_hook(env, cleanup, nullptr);

  return exports;
}

}  // namespace

NAPI_MODULE(swipe_gesture, Init)
