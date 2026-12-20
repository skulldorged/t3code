// oxlint-disable effecttsgo/node-builtin-import -- KWin loads session scripts by local filename.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { Message, sessionBus } from "dbus-next";

const scripting = "org.kde.kwin.Scripting";
const iface = "com.t3tools.Occlusion";

// Wayland doesn't expose the foreground window to applications. Keep the window list
// inside KWin and send only a boolean, never titles, identities or coordinates.
function script(pid: number, destination: string) {
  return `
    let previous;
    function update() {
      const active = workspace.activeWindow;
      let covered = false;
      if (active && active.fullScreen && !active.minimized && active.pid !== ${pid}) {
        const rect = active.frameGeometry;
        const windows = workspace.windowList().filter(w => w.normalWindow && w.pid === ${pid} && !w.minimized);
        covered = windows.length > 0 && windows.every(w => {
          const r = w.frameGeometry;
          return !w.keepAbove && r.x >= rect.x && r.y >= rect.y &&
            r.x + r.width <= rect.x + rect.width && r.y + r.height <= rect.y + rect.height;
        });
      }
      if (previous === covered) return;
      previous = covered;
      callDBus("${destination}", "/Occlusion", "${iface}", "Changed", covered);
    }
    function watch(w) {
      w.fullScreenChanged.connect(update);
      w.minimizedChanged.connect(update);
      w.frameGeometryChanged.connect(() => {
        if (w.pid === ${pid} || (w.fullScreen && w === workspace.activeWindow)) update();
      });
      if (w.pid === ${pid}) w.keepAboveChanged.connect(update);
    }
    workspace.windowActivated.connect(update);
    workspace.windowAdded.connect(w => { watch(w); update(); });
    workspace.windowRemoved.connect(update);
    workspace.windowList().forEach(watch);
    update();
  `;
}

export function watchKWinOcclusion(report: (covered: boolean) => void) {
  let bus: ReturnType<typeof sessionBus>;
  try {
    bus = sessionBus();
  } catch {
    // A missing session bus must not block window startup.
    return () => {};
  }
  let owner: string | undefined;
  let closed = false;
  const call = (member: string, signature: string, body: unknown[]) =>
    bus.call(
      new Message({
        destination: "org.kde.KWin",
        path: "/Scripting",
        interface: scripting,
        member,
        signature,
        body,
      }),
    );

  bus.addMethodHandler((message: Message) => {
    if (
      !owner ||
      message.sender !== owner ||
      message.path !== "/Occlusion" ||
      message.interface !== iface ||
      message.member !== "Changed" ||
      message.signature !== "b"
    )
      return false;
    cleanup();
    if (!closed) report(message.body[0] === true);
    bus.send(Message.newMethodReturn(message));
    return true;
  });
  let name: string | undefined;
  let dir: string | undefined;
  const cleanup = () => {
    if (dir) void NodeFSP.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    dir = undefined;
  };
  const start = async () => {
    // The bus assigns a private destination during Hello.
    if (!("name" in bus) || typeof bus.name !== "string") return;
    dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-kwin-"));
    const file = NodePath.join(dir, "occlusion.js");
    const plugin = NodePath.basename(dir);
    await NodeFSP.writeFile(file, script(process.pid, bus.name));
    if (closed) return;
    const reply = await call("loadScript", "ss", [file, plugin]);
    const id: unknown = reply?.body[0];
    if (typeof id !== "number" || id < 0 || !reply) {
      cleanup();
      return;
    }
    name = plugin;
    owner = reply.sender;
    // Script IDs can collide after another script unloads. Start pending scripts
    // by the manager, and keep the file until KWin sends the initial report.
    if (!closed) await call("start", "", []);
  };
  let ready: Promise<void> | undefined;
  const stop = () => {
    if (closed) return;
    closed = true;
    report(false);
    void Promise.resolve(ready)
      .catch(() => undefined)
      .then(() => (name ? call("unloadScript", "s", [name]) : null))
      .catch(() => undefined)
      .finally(() => {
        cleanup();
        bus.disconnect();
      });
  };
  bus.on("error", stop);
  bus.on("connect", () => {
    if (closed) return;
    ready = start();
    void ready.catch(stop);
  });
  return stop;
}
