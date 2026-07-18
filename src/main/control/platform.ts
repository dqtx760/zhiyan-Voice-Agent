/**
 * Platform abstraction layer for Daisy Voice Agent.
 * Exports the correct platform-specific implementation based on process.platform.
 */

const isWindows = process.platform === "win32";
const isMac = process.platform === "darwin";

// Dynamically import the correct platform module
// Using conditional exports to avoid loading macOS modules on Windows and vice versa

let platform: typeof import("./macos");

if (isWindows) {
  platform = require("./windows") as typeof import("./macos");
} else {
  // Default to macOS for backward compatibility
  platform = require("./macos") as typeof import("./macos");
}

export const {
  openApplication,
  quitApplication,
  quitAllApplications,
  typeText,
  pressKeys,
  getFrontmostApplication,
  readSelectedText,
  getClipboardText,
  writeClipboardText,
  getCurrentTime,
  readFile,
  writeFile,
  createFile,
  deleteFile,
  downloadMedia,
  listDirectory,
  runShellCommand,
  createNote,
  searchNotes,
  createReminder,
  createCalendarEvent,
  getCalendarEvents,
  setTimer,
  setAlarm,
  searchMaps,
  openUrl,
  switchAudioOutput,
  sendEmail,
  readUnreadEmails,
  getRecentEmails,
  searchEmails,
  trimVideo,
  convertVideo,
  convertDocument,
  editDocument,
  editPdf,
  executeTool,
} = platform;

export { isWindows, isMac };
