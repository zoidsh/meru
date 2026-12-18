import { describe, expect, it } from "vitest";

import { isPartitionFolder, partitionFolderName } from "./partition-folders.ts";

describe(partitionFolderName, () => {
  it.each(["8f3a2c1e-1111-4abc-9def-000000000000", "work", "p0"])(
    "names %s, which Electron's folder is named as",
    (id) => {
      expect(partitionFolderName(id)).toBe(id);
    }
  );

  it.each([
    "",
    "..",
    ".",
    "x/y",
    String.raw`x\y`,
    "../x",
    "Work",
    "8F3A2C1E-1111-4ABC-9DEF-000000000000",
    "a b",
    "ü",
    "a.b",
    "x".repeat(65),
  ])(
    "refuses %j, whose folder Electron names otherwise or puts elsewhere",
    (id) => {
      expect(partitionFolderName(id)).toBeUndefined();
    }
  );
});

describe(isPartitionFolder, () => {
  const partitions = "/data/Meru/Partitions";

  it("takes a folder directly inside Partitions under its own name", () => {
    expect(
      isPartitionFolder({
        partitions,
        folder: "/data/Meru/Partitions/work",
        name: "work",
        separator: "/",
      })
    ).toBeTruthy();
    expect(
      isPartitionFolder({
        partitions: String.raw`C:\Users\a\Meru\Partitions`,
        folder: String.raw`C:\Users\a\Meru\Partitions\work`,
        name: "work",
        separator: "\\",
      })
    ).toBeTruthy();
  });

  it.each([
    ["a link out of Partitions", "/elsewhere/work"],
    ["a link to another profile's folder", "/data/Meru/Partitions/home"],
    ["the user data folder", "/data/Meru"],
    ["Partitions itself", partitions],
    ["a folder deeper down", "/data/Meru/Partitions/work/work"],
    ["a sibling that starts the same", "/data/Meru/Partitions-old/work"],
  ])("refuses %s", (_what, folder) => {
    expect(
      isPartitionFolder({ partitions, folder, name: "work", separator: "/" })
    ).toBeFalsy();
  });

  it("refuses a name of a shape no partition of Meru's has, and an empty Partitions", () => {
    expect(
      isPartitionFolder({
        partitions,
        folder: "/data/Meru/Partitions/..",
        name: "..",
        separator: "/",
      })
    ).toBeFalsy();
    expect(
      isPartitionFolder({
        partitions: "",
        folder: "/work",
        name: "work",
        separator: "/",
      })
    ).toBeFalsy();
  });
});
