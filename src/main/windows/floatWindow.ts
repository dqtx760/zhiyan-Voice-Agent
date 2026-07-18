import path from "node:path";
import { BrowserWindow, screen } from "electron";
import { IPC_CHANNELS } from "../ipc/channels";
import { log } from "../utils/logger";

const ORB_SIZE = 92;

let floatWindow: BrowserWindow | null = null;

let hideTimeout: NodeJS.Timeout | null = null;

function getOrbPosition(): { x: number; y: number } {
  const display = screen.getPrimaryDisplay();
  const { x: screenX, y: screenY, width: screenWidth, height: screenHeight } = display.bounds;
  const x = screenX + Math.round((screenWidth - ORB_SIZE) / 2);

  let y: number;
  if (process.platform === "win32") {
    // Windows: position above the taskbar (typically ~40px at bottom)
    // Use workArea to exclude taskbar, then add a small offset
    const { height: workHeight } = display.workArea;
    const taskbarHeight = screenHeight - workHeight;
    y = screenY + workHeight - ORB_SIZE - 8; // 8px padding above taskbar
  } else {
    // macOS: position at top
    y = screenY - 20;
  }

  return { x, y };
}

export function createFloatWindow(): BrowserWindow {
  if (floatWindow && !floatWindow.isDestroyed()) {
    return floatWindow;
  }

  const { x, y } = getOrbPosition();

  floatWindow = new BrowserWindow({
    width: ORB_SIZE,
    height: ORB_SIZE,
    x,
    y,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "../../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  floatWindow.loadFile(path.join(__dirname, "../../renderer/float.html"));
  // Do not use Electron's system-wide content protection here. It also hides
  // the orb from third-party screen recorders such as Screen Studio. Daisy's
  // own full-screen capture path hides the orb only for that single frame.
  if (process.platform === "darwin") {
    floatWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    floatWindow.setAlwaysOnTop(true, "screen-saver");
  } else {
    // On Windows, setVisibleOnAllWorkspaces is not supported
    // Use setAlwaysOnTop with a simpler level
    floatWindow.setAlwaysOnTop(true, "floating");
  }
  floatWindow.setIgnoreMouseEvents(true);

  floatWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("Float window render process gone:", details);
  });

  floatWindow.webContents.on("console-message", (_event, level, message) => {
    const levels = ["debug", "log", "warn", "error"];
    console.error(`[float:${levels[level] ?? level}] ${message}`);
  });

  floatWindow.on("closed", () => {
    floatWindow = null;
  });

  return floatWindow;
}

export function getFloatWindow(): BrowserWindow | null {
  return floatWindow;
}

export function showFloatWindow(): void {
  if (!floatWindow || floatWindow.isDestroyed()) return;
  
  if (hideTimeout) {
    clearTimeout(hideTimeout);
    hideTimeout = null;
  }

  // 1. Show the window immediately to eliminate visual delay!
  floatWindow.showInactive();

  // 2. Reposition it only if display boundary changed, to avoid blocking display server queries
  try {
    const { x, y } = getOrbPosition();
    const currentPos = floatWindow.getPosition();
    if (currentPos[0] !== x || currentPos[1] !== y) {
      floatWindow.setPosition(x, y);
    }
  } catch (err) {
    console.error("Error setting float window position:", err);
  }

  sendToFloatWindow(IPC_CHANNELS.SHOW_WINDOW);
  log("Float window shown");
}

export function hideFloatWindow(): void {
  if (!floatWindow || floatWindow.isDestroyed()) return;
  sendToFloatWindow(IPC_CHANNELS.HIDE_WINDOW);
  
  if (hideTimeout) {
    clearTimeout(hideTimeout);
  }
  
  hideTimeout = setTimeout(() => {
    hideTimeout = null;
    if (floatWindow && !floatWindow.isDestroyed()) {
      floatWindow.hide();
      log("Float window hidden");
    }
  }, 300);
}

export function sendToFloatWindow(channel: string, ...args: unknown[]): void {
  try {
    if (floatWindow && !floatWindow.isDestroyed() && !floatWindow.webContents.isDestroyed()) {
      floatWindow.webContents.send(channel, ...args);
    }
  } catch (err) {
    // Suppress disposed frame or hidden webContents errors
    console.error(`Error sending to float window on channel ${channel}:`, err);
  }
}
