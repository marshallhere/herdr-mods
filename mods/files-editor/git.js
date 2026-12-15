export const STATUS = ["--no-optional-locks", "-c", "core.fsmonitor=false",
  "status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all"];

export function parseStatus(output) {
  const marks = new Map(), counts = new Map();
  let head = "", oid = "";
  for (const record of output.split("\0")) {
    if (record.startsWith("# branch.head ")) head = record.slice(14);
    if (record.startsWith("# branch.oid ")) oid = record.slice(13);
    if (record.startsWith("? ")) {
      marks.set(record.slice(2), "?");
    } else if (record.startsWith("1 ") || record.startsWith("u ")) {
      const conflict = record[0] === "u";
      // The path is the final field, and can itself contain spaces or newlines.
      const fields = record.split(" ", conflict ? 10 : 8);
      const path = record.slice(fields.join(" ").length + 1);
      const xy = fields[1];
      marks.set(path, conflict ? "U" : xy.includes("D") ? "D" : xy.includes("A") ? "A" : "M");
    }
  }
  for (const path of marks.keys()) {
    for (let slash = path.lastIndexOf("/"); slash > 0; slash = path.lastIndexOf("/", slash - 1)) {
      const parent = path.slice(0, slash);
      counts.set(parent, (counts.get(parent) ?? 0) + 1);
    }
  }
  return { branch: head === "(detached)" ? oid.slice(0, 7) : head, marks, counts };
}
