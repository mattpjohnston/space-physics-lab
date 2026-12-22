import { preview } from "vite";

// Keep Vite and its worker runtime isolated from the browser driver.
process.once("disconnect", () => process.kill(process.pid, "SIGTERM"));
const server = await preview({ preview: { host: "127.0.0.1", port: 0, strictPort: true } });
process.send(server.resolvedUrls.local[0]);
