import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
const types = { js: "text/javascript", css: "text/css", html: "text/html" };
const server = createServer(async (req, res) => {
  try {
    const path = req.url.split("?")[0];
    const file = path === "/" ? "index.html" : path.slice(1);
    if (
      file !== "index.html" &&
      !/^assets\/[a-zA-Z0-9_.-]+\.(css|js)$/.test(file)
    )
      throw Error();
    const data = await readFile(new URL("./dist/" + file, import.meta.url));
    res.writeHead(200, {
      "Content-Type": types[file.split(".").pop()] + "; charset=utf-8",
      "Cache-Control": "no-cache",
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("Not Found");
  }
});
server.on("error", (e) => {
  console.error(e.message);
  process.exitCode = 1;
});
server.listen(5173, "127.0.0.1", () => {
  const url = "http://127.0.0.1:5173/";
  console.log("Prompt Manager   " + url + "   Ctrl+C to stop");
  if (process.platform === "win32" && process.argv.includes("--open"))
    execFile("explorer.exe", [url], () => {});
});
