import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createPartitionFolders } from "./partition-folders.ts";

const made: string[] = [];

/** A user data folder on disk with a partition for each name, each holding a cookie file. */
const userData = async (names: string[]) => {
  const root = await mkdtemp(path.join(tmpdir(), "meru-partitions-"));

  made.push(root);

  await Promise.all(
    names.map(async (name) => {
      await mkdir(path.join(root, "Partitions", name, "Network"), {
        recursive: true,
      });
      await writeFile(
        path.join(root, "Partitions", name, "Network", "Cookies"),
        name
      );
    })
  );

  return root;
};

describe(createPartitionFolders, () => {
  afterEach(async () => {
    await Promise.all(
      made.splice(0).map((folder) => rm(folder, { recursive: true }))
    );
  });

  it("deletes the folder with all it holds and leaves the others whole", async () => {
    const root = await userData(["work", "home"]);

    await expect(createPartitionFolders(root).remove("work")).resolves.toBe(
      "deleted"
    );

    await expect(readdir(path.join(root, "Partitions"))).resolves.toStrictEqual(
      ["home"]
    );
    await expect(
      readFile(
        path.join(root, "Partitions", "home", "Network", "Cookies"),
        "utf-8"
      )
    ).resolves.toBe("home");
  });

  it("answers missing for a folder that is not there, or no Partitions at all", async () => {
    const root = await userData(["home"]);
    const bare = await userData([]);

    await expect(createPartitionFolders(root).remove("work")).resolves.toBe(
      "missing"
    );
    await expect(createPartitionFolders(bare).remove("work")).resolves.toBe(
      "missing"
    );
  });

  it("refuses a link out of Partitions and touches neither it nor what it points to", async () => {
    const root = await userData(["home"]);
    const outside = await userData(["kept"]);
    const target = path.join(outside, "Partitions", "kept");

    await symlink(target, path.join(root, "Partitions", "work"), "junction");

    await expect(createPartitionFolders(root).remove("work")).resolves.toBe(
      "refused"
    );
    const entries = await readdir(path.join(root, "Partitions"));

    expect(entries.toSorted()).toStrictEqual(["home", "work"]);
    await expect(
      readFile(path.join(target, "Network", "Cookies"), "utf-8")
    ).resolves.toBe("kept");
  });

  it("refuses a link to another profile's folder", async () => {
    const root = await userData(["home"]);

    await symlink(
      path.join(root, "Partitions", "home"),
      path.join(root, "Partitions", "work"),
      "junction"
    );

    await expect(createPartitionFolders(root).remove("work")).resolves.toBe(
      "refused"
    );
    await expect(
      readFile(
        path.join(root, "Partitions", "home", "Network", "Cookies"),
        "utf-8"
      )
    ).resolves.toBe("home");
  });

  it("deletes a link inside the folder, never what it points to", async () => {
    const root = await userData(["work"]);
    const outside = await userData(["kept"]);

    await symlink(
      path.join(outside, "Partitions", "kept"),
      path.join(root, "Partitions", "work", "link"),
      "junction"
    );

    await expect(createPartitionFolders(root).remove("work")).resolves.toBe(
      "deleted"
    );
    await expect(
      readFile(
        path.join(outside, "Partitions", "kept", "Network", "Cookies"),
        "utf-8"
      )
    ).resolves.toBe("kept");
  });

  it.each(["..", "x/..", "../Partitions", ".", ""])(
    "refuses %j without looking, which would reach outside the folder",
    async (name) => {
      const root = await userData(["home"]);

      await expect(createPartitionFolders(root).remove(name)).resolves.toBe(
        "refused"
      );
      await expect(readdir(root)).resolves.toStrictEqual(["Partitions"]);
    }
  );
});
