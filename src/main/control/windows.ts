import { exec } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { BrowserWindow } from "electron";
import { log, logError } from "../utils/logger";
import { matchApp } from "../command/router";
import { getBundledBin, config } from "../config/env";

const execAsync = promisify(exec);

function expandPath(p: string): string {
  if (p.startsWith("~")) {
    return path.join(os.homedir(), p.slice(1));
  }
  // Convert forward slashes to backslashes on Windows
  return p.replace(/\//g, path.sep);
}

// ==================== PowerShell helper ====================

async function runPowerShell(script: string): Promise<string> {
  try {
    const { stdout } = await execAsync(
      `powershell -NoProfile -NonInteractive -Command "${script.replace(/"/g, '\\"')}"`,
      { timeout: 15000 }
    );
    return stdout.trim();
  } catch (error) {
    throw new Error(`PowerShell 执行失败: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// ==================== Application Control ====================

export async function getDefaultBrowserBundleId(): Promise<string> {
  try {
    const { stdout } = await execAsync(
      'powershell -NoProfile -Command "(Get-ItemProperty \'HKCU:\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice\').ProgId"'
    );
    return stdout.trim() || "ChromeHTML";
  } catch {
    return "ChromeHTML";
  }
}

export async function openApplication(name: string): Promise<string> {
  let target = name;

  const isBrowserKeyword = ["browser", "默认浏览器", "浏览器", "default_browser", "default browser"].includes(name.trim().toLowerCase());

  if (isBrowserKeyword) {
    try {
      await execAsync("start msedge", { shell: "cmd.exe" });
      return "已打开默认浏览器";
    } catch {
      try {
        await execAsync("start chrome", { shell: "cmd.exe" });
        return "已打开默认浏览器";
      } catch {
        return "无法打开默认浏览器";
      }
    }
  }

  const matched = matchApp(name);
  if (matched) {
    target = matched.name;
  }

  try {
    // Try Start-Process which works for most Windows apps
    await runPowerShell(`Start-Process "${target}"`);
    return `已打开 ${target}`;
  } catch {
    try {
      // Fallback: try shell execute
      await execAsync(`start "" "${target}"`, { shell: "cmd.exe" });
      return `已打开 ${target}`;
    } catch {
      return `无法打开 ${name}，请检查应用名称是否正确`;
    }
  }
}

export async function quitApplication(name: string): Promise<string> {
  try {
    let targetName = name;
    const isBrowserKeyword = ["browser", "默认浏览器", "浏览器", "default_browser", "default browser"].includes(name.trim().toLowerCase());

    if (isBrowserKeyword) {
      targetName = "chrome";
    } else {
      const matched = matchApp(name);
      if (matched) {
        targetName = matched.name;
      }
    }

    log(`quitApplication: resolved "${name}" -> "${targetName}"`);

    // Use taskkill to gracefully terminate
    try {
      await execAsync(`taskkill /IM "${targetName}.exe" /FI "STATUS eq RUNNING"`, { timeout: 5000 });
      await new Promise(resolve => setTimeout(resolve, 500));
      return `已关闭 ${name}`;
    } catch {
      // Try force kill
      try {
        await execAsync(`taskkill /F /IM "${targetName}.exe"`, { timeout: 3000 });
        return `已关闭 ${name}`;
      } catch {
        return `无法关闭 ${name}，可能该应用未在运行`;
      }
    }
  } catch (error) {
    return `关闭 ${name} 失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function quitAllApplications(excludeNames: string[] = []): Promise<string> {
  try {
    const defaultExcludes = ["explorer", "cmd", "powershell", "Daisy", "知言", "WindowsTerminal"];
    const allExcludes = new Set([...defaultExcludes, ...excludeNames]);

    const { stdout } = await execAsync(
      'powershell -NoProfile -Command "Get-Process | Where-Object {$_.MainWindowTitle -ne \\"\\"} | Select-Object -ExpandProperty ProcessName"'
    );
    const processes = stdout.split("\n").map(s => s.trim()).filter(Boolean);

    let quitCount = 0;
    for (const proc of processes) {
      if (!allExcludes.has(proc)) {
        try {
          await execAsync(`taskkill /IM "${proc}.exe"`, { timeout: 2000 });
          quitCount++;
        } catch {
          // ignore
        }
      }
    }
    return `已成功关闭 ${quitCount} 个应用程序`;
  } catch (error) {
    return `关闭应用程序失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

// ==================== Input Simulation ====================

export async function typeText(text: string): Promise<string> {
  try {
    // Use PowerShell SendKeys for text input
    const escaped = text.replace(/'/g, "''");
    await runPowerShell(
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${escaped}')`
    );
    return "已输入文字";
  } catch (error) {
    return `输入文字失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function pressKeys(keys: string): Promise<string> {
  try {
    const normalized = keys.toLowerCase().replace(/\s+/g, "");
    const parts = normalized.split("+");
    const mainKey = parts[parts.length - 1];
    const modifiers = parts.slice(0, -1);

    // Map to SendKeys format
    const keyMap: Record<string, string> = {
      command: "^",   // Ctrl on Windows
      cmd: "^",
      ctrl: "^",
      control: "^",
      alt: "%",
      option: "%",
      shift: "+",
      return: "{ENTER}",
      enter: "{ENTER}",
      escape: "{ESC}",
      esc: "{ESC}",
      tab: "{TAB}",
      space: " ",
      backspace: "{BACKSPACE}",
      delete: "{DELETE}",
      up: "{UP}",
      down: "{DOWN}",
      left: "{LEFT}",
      right: "{RIGHT}",
      f1: "{F1}",
      f2: "{F2}",
      f3: "{F3}",
      f4: "{F4}",
      f5: "{F5}",
      f6: "{F6}",
      f7: "{F7}",
      f8: "{F8}",
      f9: "{F9}",
      f10: "{F10}",
      f11: "{F11}",
      f12: "{F12}",
    };

    let sendKeysStr = "";
    // Add modifiers
    for (const mod of modifiers) {
      if (keyMap[mod]) sendKeysStr += keyMap[mod];
    }
    // Add main key
    if (mainKey in keyMap) {
      sendKeysStr += keyMap[mainKey];
    } else {
      sendKeysStr += mainKey.length === 1 ? mainKey : `{${mainKey.toUpperCase()}}`;
    }

    await runPowerShell(
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${sendKeysStr}')`
    );
    return `已发送快捷键 ${keys}`;
  } catch (error) {
    return `发送快捷键失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function getFrontmostApplication(): Promise<string> {
  try {
    const name = await runPowerShell(
      "(Get-Process | Where-Object {$_.MainWindowTitle -ne ''} | Select-Object -First 1).ProcessName"
    );
    return `当前最前面的应用是：${name}`;
  } catch (error) {
    return `获取当前应用失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function readSelectedText(): Promise<string> {
  try {
    const { clipboard } = require("electron");
    let originalClipboard = "";
    try {
      originalClipboard = clipboard.readText() || "";
    } catch { /* ignore */ }

    // Copy selected text via Ctrl+C
    await runPowerShell(
      'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait(\'^c\')'
    );
    await new Promise(resolve => setTimeout(resolve, 300));

    let selected = "";
    try {
      selected = clipboard.readText() || "";
    } catch {
      return "没有读取到选中的文字，请确认当前有选中的内容";
    }

    // Restore original clipboard
    if (originalClipboard) {
      try {
        clipboard.writeText(originalClipboard);
      } catch { /* ignore */ }
    }

    if (!selected || selected === originalClipboard) {
      return "没有读取到选中的文字，请确认当前有选中的内容";
    }
    return `选中的文字是：${selected}`;
  } catch (error) {
    return `读取选中文本失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function getClipboardText(): Promise<string> {
  try {
    const { clipboard } = require("electron");
    const text = clipboard.readText();
    return text.trim() || "剪贴板为空，或不包含文本内容。";
  } catch (error) {
    return `获取剪贴板失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function writeClipboardText(text: string): Promise<string> {
  try {
    const { clipboard } = require("electron");
    clipboard.writeText(text);
    log(`writeClipboardText: wrote ${text.length} characters`);
    return `已成功复制到剪贴板。`;
  } catch (error) {
    return `写入剪贴板失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

// ==================== Email (Windows: not directly supported) ====================

export async function sendEmail(to: string, subject: string, body: string): Promise<string> {
  try {
    // Open mailto: link in default email client
    const mailtoUrl = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    await execAsync(`start "" "${mailtoUrl}"`, { shell: "cmd.exe" });
    return `已打开邮件客户端，准备发送给「${to}」，主题：「${subject}」。请在邮件客户端中确认发送。`;
  } catch (error) {
    return `打开邮件客户端失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function readUnreadEmails(_limit: number = 5): Promise<string> {
  return "Windows 版暂不支持直接读取邮件，请使用浏览器打开邮箱查看。";
}

export async function getRecentEmails(_limit: number = 5): Promise<string> {
  return "Windows 版暂不支持直接读取邮件，请使用浏览器打开邮箱查看。";
}

export async function searchEmails(_query: string, _limit: number = 5): Promise<string> {
  return "Windows 版暂不支持直接搜索邮件，请使用浏览器打开邮箱搜索。";
}

// ==================== System Utilities ====================

export async function getCurrentTime(): Promise<string> {
  const now = new Date();
  const days = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  const dayOfWeek = days[now.getDay()];
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const date = now.getDate();
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  return `当前时间是 ${year}年${month}月${date}日 ${dayOfWeek} ${hours}:${minutes}`;
}

export async function readFile(filePath: string): Promise<string> {
  const resolved = expandPath(filePath);
  try {
    const content = fs.readFileSync(resolved, "utf-8");
    const truncated = content.length > 100000 ? content.slice(0, 100000) + "\n...(内容过长，已截断)" : content;
    return `文件 ${filePath} 的内容：\n${truncated}`;
  } catch (error) {
    return `读取文件失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function writeFile(filePath: string, content: string): Promise<string> {
  const resolved = expandPath(filePath);
  try {
    const dir = path.dirname(resolved);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(resolved, content, "utf-8");
    return `已写入文件 ${filePath}（${content.length} 字符）`;
  } catch (error) {
    return `写入文件失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function createFile(filePath: string, content: string): Promise<string> {
  const resolved = expandPath(filePath);
  try {
    if (fs.existsSync(resolved)) {
      return `文件 ${filePath} 已存在，未做修改。如需覆盖请明确说明。`;
    }
    const dir = path.dirname(resolved);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(resolved, content, "utf-8");
    return `已创建文件 ${filePath}`;
  } catch (error) {
    return `创建文件失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function deleteFile(filePath: string): Promise<string> {
  const resolved = expandPath(filePath);
  try {
    if (!fs.existsSync(resolved)) {
      return `文件 ${filePath} 不存在`;
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      fs.rmdirSync(resolved);
    } else {
      fs.unlinkSync(resolved);
    }
    return `已删除 ${filePath}`;
  } catch (error) {
    return `删除文件失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function downloadMedia(url: string, type: string = "video", destination?: string): Promise<string> {
  try {
    const defaultDir = path.join(os.homedir(), "Downloads");
    let saveDir = destination ? expandPath(destination) : defaultDir;

    if (!fs.existsSync(saveDir)) {
      fs.mkdirSync(saveDir, { recursive: true });
    }

    log(`downloadMedia: starting download for ${url} (type: ${type}) to: ${saveDir}`);

    let ytdlpPath = getBundledBin("yt-dlp");

    let args = "";
    if (type === "audio") {
      args = `-x --audio-format mp3 --audio-quality 0 -o "%(title)s.%(ext)s"`;
    } else {
      args = `-f "bv*+ba/b" --merge-output-format mp4 -o "%(title)s.mp4"`;
    }

    const cmd = `"${ytdlpPath}" ${args} -P "${saveDir}" "${url}"`;
    log(`downloadMedia: running: ${cmd}`);

    const { stdout } = await execAsync(cmd, { timeout: 300000 });

    const destMatch = stdout.match(/Destination:\s*(.+)/i) || stdout.match(/Merging formats into\s*"(.*?)"/i);
    let filename = "";
    if (destMatch && destMatch[1]) {
      filename = path.basename(destMatch[1].replace(/"/g, "").trim());
    }

    const savedName = filename ? `「${filename}」` : "媒体文件";
    return `已成功下载${type === "audio" ? "音频" : "视频"}${savedName}并保存至下载文件夹。`;
  } catch (error) {
    logError("downloadMedia failed", error);
    return `下载失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function listDirectory(dirPath: string): Promise<string> {
  const resolved = expandPath(dirPath || path.join(os.homedir(), "Desktop"));
  try {
    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    const items = entries.map((entry) => {
      const type = entry.isDirectory() ? "[文件夹]" : "[文件]";
      return `${type} ${entry.name}`;
    });
    if (items.length === 0) {
      return `目录 ${dirPath} 为空`;
    }
    return `目录 ${dirPath} 的内容：\n${items.join("\n")}`;
  } catch (error) {
    return `列出目录失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function runShellCommand(command: string): Promise<string> {
  try {
    // Use cmd.exe for shell commands on Windows
    const { stdout, stderr } = await execAsync(command, {
      maxBuffer: 1024 * 1024 * 5,
      timeout: 30000,
      cwd: os.homedir(),
      shell: "cmd.exe",
    });
    const output = (stdout + (stderr ? `\nSTDERR: ${stderr}` : "")).trim();
    const truncated = output.length > 5000 ? output.slice(0, 5000) + "\n...(输出过长，已截断)" : output;
    return truncated || "命令执行完成（无输出）";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `命令执行失败: ${message}`;
  }
}

// ==================== Notes / Reminders / Calendar (not available on Windows) ====================

export async function createNote(_title: string, _body: string): Promise<string> {
  return "Windows 版暂不支持备忘录功能。你可以使用 OneNote 或其他笔记应用。";
}

export async function searchNotes(_query: string): Promise<string> {
  return "Windows 版暂不支持备忘录搜索功能。";
}

export async function createReminder(_title: string, _dueDate?: string, _notes?: string): Promise<string> {
  return "Windows 版暂不支持提醒事项功能。你可以使用 Windows 闹钟和时钟应用。";
}

export async function createCalendarEvent(_title: string, _startDate: string, _endDate?: string, _location?: string, _notes?: string): Promise<string> {
  return "Windows 版暂不支持日历功能。你可以使用 Outlook 日历。";
}

export async function getCalendarEvents(_days: number): Promise<string> {
  return "Windows 版暂不支持日历查询功能。";
}

// ==================== Timer / Alarm ====================

export async function setTimer(seconds: number): Promise<string> {
  try {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    const desc = mins > 0 ? `${mins}分${secs > 0 ? secs + "秒" : ""}` : `${secs}秒`;

    // Use PowerShell to schedule a notification
    const psScript = `
      Start-Sleep -Seconds ${seconds}
      [System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms')
      [System.Windows.Forms.MessageBox]::Show('计时器完成：${desc}', '知言计时器', 'OK', 'Information')
    `;
    // Run in background
    execAsync(`powershell -NoProfile -Command "& { ${psScript.replace(/"/g, '\\"')} }"`, { timeout: (seconds + 10) * 1000 })
      .catch(() => {});

    return `已设置计时器：${desc}`;
  } catch (error) {
    return `设置计时器失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function setAlarm(time: string, label?: string): Promise<string> {
  try {
    const parts = time.trim().split(/[\s/]/);
    const datePart = parts[0].split("-");
    const timePart = parts[1] ? parts[1].split(":") : ["7", "0"];
    const y = parseInt(datePart[0]);
    const m = parseInt(datePart[1]);
    const d = parseInt(datePart[2]);
    const h = parseInt(timePart[0]);
    const min = parseInt(timePart[1] || "0");

    const now = new Date();
    const alarmDate = new Date(y, m - 1, d, h, min, 0);
    const diffMs = alarmDate.getTime() - now.getTime();

    if (diffMs <= 0) {
      return `闹钟时间 ${time} 已过期，请指定一个未来的时间`;
    }

    const diffSec = Math.round(diffMs / 1000);
    const diffMins = Math.round(diffSec / 60);
    let timeDesc: string;
    if (diffMins < 60) {
      timeDesc = `${diffMins}分钟后`;
    } else if (diffMins < 1440) {
      timeDesc = `${Math.round(diffMins / 60 * 10) / 10}小时后`;
    } else {
      timeDesc = `${Math.round(diffMins / 1440 * 10) / 10}天后`;
    }

    const alarmLabel = label || "闹钟";
    const alarmTimeStr = `${m}月${d}日 ${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;

    // Schedule background notification
    const psScript = `
      Start-Sleep -Seconds ${diffSec}
      [System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms')
      [System.Windows.Forms.MessageBox]::Show('${alarmLabel}：${alarmTimeStr}', '知言闹钟', 'OK', 'Information')
    `;
    execAsync(`powershell -NoProfile -Command "& { ${psScript.replace(/"/g, '\\"')} }"`, { timeout: (diffSec + 10) * 1000 })
      .catch(() => {});

    return `已设置闹钟「${alarmLabel}」，时间：${alarmTimeStr}（${timeDesc}响起）`;
  } catch (error) {
    return `设置闹钟失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

// ==================== Maps / URL ====================

export async function searchMaps(query: string): Promise<string> {
  try {
    await execAsync(`start "" "https://www.bing.com/maps?q=${encodeURIComponent(query)}"`, { shell: "cmd.exe" });
    return `已在地图中搜索「${query}」`;
  } catch (error) {
    return `地图搜索失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function openUrl(url: string): Promise<string> {
  try {
    let finalUrl = url.trim();
    if (!/^https?:\/\//.test(finalUrl)) {
      finalUrl = "https://" + finalUrl;
    }
    await execAsync(`start "" "${finalUrl}"`, { shell: "cmd.exe" });
    return `已用默认浏览器打开 ${finalUrl}`;
  } catch (error) {
    return `打开网址失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function switchAudioOutput(deviceName: string): Promise<string> {
  try {
    // Use PowerShell to list audio devices
    const devices = await runPowerShell(
      'Get-AudioDevice -List | Where-Object {$_.Type -eq "Playback"} | Select-Object -ExpandProperty Name'
    );
    const lines = devices.split("\n").map(l => l.trim()).filter(Boolean);

    if (lines.length === 0) {
      return "未找到音频输出设备。请确保已安装 AudioDeviceCmdlets 模块。";
    }

    const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, "");
    const target = deviceName.toLowerCase();
    const targetNorm = normalize(deviceName);

    let best = lines.find((d) => d.toLowerCase() === target);
    if (!best) {
      best = lines.find((d) => normalize(d) === targetNorm);
    }
    if (!best) {
      best = lines.find((d) => d.toLowerCase().includes(target) || target.includes(d.toLowerCase()));
    }
    if (!best) {
      best = lines.find((d) => normalize(d).includes(targetNorm) || targetNorm.includes(normalize(d)));
    }

    if (!best) {
      return `找不到音频设备「${deviceName}」。当前可用设备：${lines.join("、")}`;
    }

    await runPowerShell(`Get-AudioDevice | Where-Object {$_.Name -eq "${best}"} | Set-AudioDevice`);
    log(`switchAudioOutput: switched to "${best}"`);
    return `已切换音频输出到「${best}」`;
  } catch (error) {
    return `切换音频输出失败: ${error instanceof Error ? error.message : String(error)}。需要安装 AudioDeviceCmdlets 模块。`;
  }
}

// ==================== Video / Document (mostly cross-platform via ffmpeg/pandoc) ====================

export async function trimVideo(source: string, start: string, end: string, output?: string): Promise<string> {
  try {
    const src = expandPath(source);
    if (!fs.existsSync(src)) return `找不到源文件「${source}」`;

    const outName = output || `clip_${start.replace(/:/g, "m")}s-${end.replace(/:/g, "m")}s.mp4`;
    const outPath = path.join(path.dirname(src), outName);

    const dur = toSeconds(end) - toSeconds(start);
    if (dur <= 0) return `截取时间范围无效：${start} 到 ${end}`;

    const cmd = `ffmpeg -y -ss "${start}" -i "${src}" -t ${dur} -c:v libx264 -preset fast -c:a aac -movflags +faststart "${outPath}"`;
    log(`trimVideo: ${cmd}`);
    await execAsync(cmd, { timeout: 120000 });
    return `已截取视频片段，保存至「${outName}」（${dur} 秒）`;
  } catch (error) {
    return `视频截取失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

export async function convertVideo(source: string, format: string, output?: string): Promise<string> {
  try {
    const src = expandPath(source);
    if (!fs.existsSync(src)) return `找不到源文件「${source}」`;

    const baseName = path.basename(src, path.extname(src));
    const outName = output || `${baseName}.${format}`;
    const outPath = path.join(path.dirname(src), outName);

    const cmd = `ffmpeg -y -i "${src}" -c:v libx264 -preset fast -c:a aac -movflags +faststart "${outPath}"`;
    log(`convertVideo: ${cmd}`);
    await execAsync(cmd, { timeout: 300000 });
    return `已转换视频格式，保存至「${outName}」`;
  } catch (error) {
    return `视频格式转换失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}

async function htmlToPdfViaElectron(htmlPath: string, pdfPath: string): Promise<void> {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
  });

  try {
    const fileUrl = `file:///${htmlPath.replace(/\\/g, "/")}`;
    await win.loadURL(fileUrl);
    await new Promise(resolve => setTimeout(resolve, 500));

    const pdfData = await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      margins: { top: 0.59, bottom: 0.59, left: 0.47, right: 0.47 },
    });

    await fs.promises.writeFile(pdfPath, pdfData);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

export async function convertDocument(source: string, target: string): Promise<string> {
  try {
    const src = expandPath(source);
    const dst = expandPath(target);
    if (!fs.existsSync(src)) return `找不到源文件「${source}」`;

    const srcExt = path.extname(src).toLowerCase();
    const dstExt = path.extname(dst).toLowerCase();

    // HTML → PDF: use Electron's built-in Chromium
    if ((srcExt === ".html" || srcExt === ".htm") && dstExt === ".pdf") {
      await htmlToPdfViaElectron(src, dst);
      return `已转换为 PDF，保存至「${path.basename(dst)}」`;
    }

    // Try pandoc for document conversion
    const pandocBin = getBundledBin("pandoc");
    const pdfEngine = dstExt === ".pdf" ? ` --pdf-engine=${getBundledBin("weasyprint")}` : "";
    const cmd = `"${pandocBin}"${pdfEngine}" "${src}" -o "${dst}"`;
    await execAsync(cmd, { timeout: 60000 });

    return `已转换文档，保存至「${path.basename(dst)}」`;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return `文档转换失败: ${msg}`;
  }
}

export async function editDocument(
  source: string, target: string, operation: string,
  color?: string, pageStart?: number, pageEnd?: number,
  code?: string
): Promise<string> {
  try {
    const src = expandPath(source);
    const dst = expandPath(target);
    if (!fs.existsSync(src)) return `找不到源文件「${source}」`;

    const ext = path.extname(src).toLowerCase();
    if (ext !== ".docx") return `edit_document 仅支持 .docx 文件`;

    // Python script is cross-platform, just need python in PATH
    let script: string;

    if (operation === "remove_colored_text") {
      const c = (color || "FF0000").replace(/[^0-9A-Fa-f]/g, "").toUpperCase();
      const pageClause = (pageStart != null && pageEnd != null)
        ? `target = range(${pageStart - 1}, ${pageEnd})`
        : `target = range(len(doc.paragraphs))`;

      script = `import docx
from docx.shared import RGBColor
doc = docx.Document(${JSON.stringify(src)})
W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
TARGET_COLOR = "${c}"
TARGET_R = int(TARGET_COLOR[0:2], 16)
TARGET_G = int(TARGET_COLOR[2:4], 16)
TARGET_B = int(TARGET_COLOR[4:6], 16)
${pageClause}
cleared = 0
for i in target:
    for run in doc.paragraphs[i].runs:
        if run.font.color and run.font.color.rgb == RGBColor(TARGET_R, TARGET_G, TARGET_B):
            run.text = " " * len(run.text)
            run.font.color.rgb = None
            cleared += 1
doc.save(${JSON.stringify(dst)})
print(f"已清除 {cleared} 个 run")
`;
    } else if (operation === "run_code") {
      script = `import docx
from docx.shared import RGBColor
W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
doc = docx.Document(${JSON.stringify(src)})
${code ?? ""}
doc.save(${JSON.stringify(dst)})
print("OK: document saved")
`;
    } else {
      return `未知操作: ${operation}`;
    }

    const scriptPath = path.join(os.tmpdir(), `daisy-edit-doc-${Date.now()}.py`);
    await fs.promises.writeFile(scriptPath, script, "utf-8");

    try {
      const { stdout, stderr } = await execAsync(`python "${scriptPath}"`, { timeout: 30000 });
      const output = stdout.trim() + (stderr.trim() ? `\nstderr: ${stderr.trim()}` : "");
      log(`editDocument: ${output}`);
      return `已编辑文档，保存至「${path.basename(dst)}」（${output}）`;
    } finally {
      await fs.promises.unlink(scriptPath).catch(() => {});
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return `文档编辑失败: ${msg}`;
  }
}

export async function editPdf(
  source: string, target: string, operation: string,
  query?: string, anchor?: string, text?: string, color?: string,
  fontsize?: number, mode?: string, replaceWith?: string
): Promise<string> {
  try {
    const src = expandPath(source);
    const dst = expandPath(target);
    if (!fs.existsSync(src)) return `找不到源文件「${source}」`;
    if (path.extname(src).toLowerCase() !== ".pdf") return `edit_pdf 仅支持 .pdf 文件`;

    let script: string;

    if (operation === "find") {
      script = `import fitz
doc = fitz.open(${JSON.stringify(src)})
query = ${JSON.stringify(query || "")}
results = []
for pno in range(len(doc)):
    page = doc[pno]
    try:
        rects = page.search_for(query)
    except Exception:
        rects = []
    for r in rects:
        results.append(f"页{pno+1} ({r.x0:.0f},{r.y0:.0f},{r.x1:.0f},{r.y1:.0f})")
print(f"找到 {len(results)} 处" if results else "未找到")
for x in results[:30]:
    print(x)
`;
    } else if (operation === "fill") {
      const c = (color || "FF0000").toUpperCase();
      script = `import fitz
doc = fitz.open(${JSON.stringify(src)})
anchor = ${JSON.stringify(anchor || "")}
text = ${JSON.stringify(text || "")}
color_hex = ${JSON.stringify(c)}
cr = int(color_hex[0:2], 16) / 255
cg = int(color_hex[2:4], 16) / 255
cb = int(color_hex[4:6], 16) / 255
fontsize = ${fontsize ?? 11}
fn = "helv" if all(ord(c) < 128 for c in text) else "china-s"
count = 0
for pno in range(len(doc)):
    page = doc[pno]
    rects = page.search_for(anchor)
    for rect in rects:
        point = fitz.Point(rect.x1 + 1, rect.y1 - 2)
        page.insert_text(point, text, fontname=fn, fontsize=fontsize, color=(cr, cg, cb))
        count += 1
doc.save(${JSON.stringify(dst)})
print(f"已填入 {count} 处")
`;
    } else if (operation === "delete") {
      const c = (color || "FF0000").toUpperCase();
      script = `import fitz
doc = fitz.open(${JSON.stringify(src)})
mode = ${JSON.stringify(mode || "text")}
count = 0
if mode == "color":
    color_hex = ${JSON.stringify(c)}
    target_int = int(color_hex, 16)
    for pno in range(len(doc)):
        page = doc[pno]
        d = page.get_text("dict")
        rects = []
        for block in d.get("blocks", []):
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    if span.get("color") == target_int:
                        rects.append(fitz.Rect(span["bbox"]))
        for r in rects:
            page.add_redact_annot(r, fill=(1, 1, 1))
        if rects:
            page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
            count += len(rects)
else:
    target = ${JSON.stringify(text || query || "")}
    for pno in range(len(doc)):
        page = doc[pno]
        rects = page.search_for(target)
        for r in rects:
            page.add_redact_annot(r, fill=(1, 1, 1))
        if rects:
            page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
            count += len(rects)
doc.save(${JSON.stringify(dst)})
print(f"已删除 {count} 处（模式={mode}）")
`;
    } else if (operation === "replace") {
      const c = (color || "000000").toUpperCase();
      script = `import fitz
doc = fitz.open(${JSON.stringify(src)})
find_text = ${JSON.stringify(query || anchor || "")}
new_text = ${JSON.stringify(replaceWith || text || "")}
color_hex = ${JSON.stringify(c)}
cr = int(color_hex[0:2], 16) / 255
cg = int(color_hex[2:4], 16) / 255
cb = int(color_hex[4:6], 16) / 255
fn = "helv" if all(ord(c) < 128 for c in new_text) else "china-s"
count = 0
for pno in range(len(doc)):
    page = doc[pno]
    rects = page.search_for(find_text)
    for r in rects:
        page.add_redact_annot(r, fill=(1, 1, 1))
    if rects:
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
        for r in rects:
            point = fitz.Point(r.x0, r.y1 - 2)
            page.insert_text(point, new_text, fontname=fn, fontsize=11, color=(cr, cg, cb))
            count += 1
doc.save(${JSON.stringify(dst)})
print(f"已替换 {count} 处")
`;
    } else {
      return `未知操作: ${operation}`;
    }

    const scriptPath = path.join(os.tmpdir(), `daisy-edit-pdf-${Date.now()}.py`);
    await fs.promises.writeFile(scriptPath, script, "utf-8");
    try {
      const { stdout, stderr } = await execAsync(`python "${scriptPath}"`, { timeout: 60000 });
      const output = stdout.trim() + (stderr.trim() ? `\nstderr: ${stderr.trim()}` : "");
      log(`editPdf: ${output}`);
      if (operation === "find") return output;
      return `已编辑 PDF，保存至「${path.basename(dst)}」（${output}）`;
    } finally {
      await fs.promises.unlink(scriptPath).catch(() => {});
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return `PDF 编辑失败: ${msg}`;
  }
}

function toSeconds(t: string): number {
  const parts = t.split(":").map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

// ==================== Tool Executor ====================

export async function executeTool(name: string, argsJson: string): Promise<string> {
  try {
    const args = JSON.parse(argsJson || "{}") as Record<string, unknown>;
    log(`executeTool: ${name} with args ${argsJson}`);

    switch (name) {
      case "web_search": {
        const { webSearch } = await import("./search");
        return await webSearch(String(args.query));
      }
      case "scrape_url": {
        const { scrapeUrl } = await import("./search");
        return await scrapeUrl(String(args.url));
      }
      case "search_wallpapers": {
        const { searchWallpapers } = await import("./search");
        return await searchWallpapers(String(args.query));
      }
      case "open_application":
        return await openApplication(String(args.name));
      case "quit_application":
        return await quitApplication(String(args.name));
      case "quit_all_applications": {
        const excludes = args.exclude_names ? (Array.isArray(args.exclude_names) ? args.exclude_names.map(String) : [String(args.exclude_names)]) : [];
        return await quitAllApplications(excludes);
      }
      case "type_text":
        return await typeText(String(args.text));
      case "press_keys":
        return await pressKeys(String(args.keys));
      case "get_frontmost_application":
        return await getFrontmostApplication();
      case "read_selected_text":
        return await readSelectedText();
      case "get_clipboard_text":
        return await getClipboardText();
      case "write_clipboard_text":
        return await writeClipboardText(String(args.text));
      case "get_current_time":
        return await getCurrentTime();
      case "weather_forecast": {
        const { weatherForecast } = await import("./weather");
        const days = parseInt(String(args.days ?? "1"), 10);
        return await weatherForecast(String(args.city), isNaN(days) ? 1 : Math.min(Math.max(days, 1), 10));
      }
      case "read_file":
        return await readFile(String(args.path));
      case "write_file":
        return await writeFile(String(args.path), String(args.content ?? ""));
      case "create_file":
        return await createFile(String(args.path), String(args.content ?? ""));
      case "delete_file":
        return await deleteFile(String(args.path));
      case "download_media":
        return await downloadMedia(
          String(args.url),
          args.type ? String(args.type) : "video",
          args.destination ? String(args.destination) : undefined
        );
      case "list_directory":
        return await listDirectory(String(args.path ?? path.join(os.homedir(), "Desktop")));
      case "run_shell_command":
        return await runShellCommand(String(args.command));
      case "create_note":
        return await createNote(String(args.title), String(args.body ?? ""));
      case "search_notes":
        return await searchNotes(String(args.query));
      case "create_reminder":
        return await createReminder(String(args.title), args.due_date ? String(args.due_date) : undefined, args.notes ? String(args.notes) : undefined);
      case "create_calendar_event":
        return await createCalendarEvent(String(args.title), String(args.start_date), args.end_date ? String(args.end_date) : undefined, args.location ? String(args.location) : undefined, args.notes ? String(args.notes) : undefined);
      case "get_calendar_events": {
        const d = parseInt(String(args.days ?? "7"), 10);
        return await getCalendarEvents(isNaN(d) ? 7 : d);
      }
      case "set_timer": {
        const s = parseInt(String(args.seconds), 10);
        return await setTimer(isNaN(s) ? 300 : s);
      }
      case "set_alarm":
        return await setAlarm(String(args.time), args.label ? String(args.label) : undefined);
      case "search_maps":
        return await searchMaps(String(args.query));
      case "sports_schedule": {
        const { sportsSchedule } = await import("./sports");
        return await sportsSchedule(String(args.league));
      }
      case "open_url":
        return await openUrl(String(args.url));
      case "switch_audio_output":
        return await switchAudioOutput(String(args.device));
      case "trim_video":
        return await trimVideo(String(args.source), String(args.start), String(args.end), args.output ? String(args.output) : undefined);
      case "convert_video":
        return await convertVideo(String(args.source), String(args.format), args.output ? String(args.output) : undefined);
      case "convert_document":
        return await convertDocument(String(args.source), String(args.target));
      case "edit_document":
        return await editDocument(
          String(args.source), String(args.target), String(args.operation ?? "remove_colored_text"),
          args.color ? String(args.color) : undefined,
          args.page_start != null ? Number(args.page_start) : undefined,
          args.page_end != null ? Number(args.page_end) : undefined,
          args.code ? String(args.code) : undefined
        );
      case "edit_pdf":
        return await editPdf(
          String(args.source), String(args.target), String(args.operation ?? "find"),
          args.query ? String(args.query) : undefined,
          args.anchor ? String(args.anchor) : undefined,
          args.text ? String(args.text) : undefined,
          args.color ? String(args.color) : undefined,
          args.fontsize != null ? Number(args.fontsize) : undefined,
          args.mode ? String(args.mode) : undefined,
          args.replace_with ? String(args.replace_with) : undefined
        );
      case "send_email":
        return await sendEmail(
          String(args.to),
          String(args.subject ?? "无主题"),
          String(args.body ?? "")
        );
      case "read_unread_emails": {
        const l = parseInt(String(args.limit ?? "5"), 10);
        return await readUnreadEmails(isNaN(l) ? 5 : l);
      }
      case "get_recent_emails": {
        const l = parseInt(String(args.limit ?? "5"), 10);
        return await getRecentEmails(isNaN(l) ? 5 : l);
      }
      case "search_emails": {
        const l = parseInt(String(args.limit ?? "5"), 10);
        return await searchEmails(String(args.query), isNaN(l) ? 5 : l);
      }
      default:
        return `未知工具: ${name}`;
    }
  } catch (error) {
    return `工具执行失败: ${error instanceof Error ? error.message : String(error)}`;
  }
}
