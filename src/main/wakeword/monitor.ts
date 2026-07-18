import { EventEmitter } from "node:events";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { log } from "../utils/logger";
import { getWhisperModelPath, getBundledBin } from "../config/env";

const execFileAsync = promisify(execFile);

const WHISPER_CLI = getBundledBin("whisper-cli");
const TEMP_DIR = path.join(os.tmpdir(), "diri-wakeword");

const SAMPLE_RATE = 16000;
const MIN_AUDIO_BYTES = SAMPLE_RATE * 2 * 0.3; // 0.3s minimum (reduced from 0.5s)
const MAX_AUDIO_BYTES = SAMPLE_RATE * 2 * 5;   // 5s maximum (reduced from 8s)
const SILENCE_THRESHOLD = 0.008;
const SILENCE_END_MS = 800;  // 0.8s silence before processing (reduced from 2s)
const SPEECH_START_MS = 0; // Trigger on first loud frame

// Default patterns for "Daisy" wake word
const DAISY_PATTERNS: RegExp[] = [
  /[嘿嗨黑喂][,\s]*[呆戴代带袋大达][西茜希溪喜细]/,
  /\b(hey|hi|hello|okay|ok)[,\s]*(daisy|daysi|dayzi|deisy|deizy)\b/i,
  /\b(hey|hi|hello|okay|ok)[,\s]*[呆戴代带袋大达][西茜希溪喜细]/i,
  /[嘿嗨黑喂][,\s]*(daisy|daysi|dayzi|deisy|deizy)/i,
];

type MonitorState = "idle" | "recording" | "paused";

export class WakeWordMonitor extends EventEmitter {
  private state: MonitorState = "idle";
  private audioBuffer: Buffer[] = [];
  private preRollBuffer: Buffer[] = [];
  private totalBytes = 0;
  private vad: VAD;
  private processing = false;
  private keyword: string;
  private keywordPatterns: RegExp[] = [];
  private whisperModel: string = "";

  constructor(keyword: string) {
    super();
    this.keyword = keyword || "嘿 Daisy";
    this.vad = new VAD(600); // Reduced from 800ms for faster response
    this.buildKeywordPatterns();
  }

  private buildKeywordPatterns(): void {
    this.keywordPatterns = [];

    // If keyword contains "Daisy" or "黛西", use the default Daisy patterns
    if (/daisy|黛西|戴西|代茜/i.test(this.keyword)) {
      this.keywordPatterns = [...DAISY_PATTERNS];
      return;
    }

    // For custom keywords like "嘿 大强", create flexible patterns
    const normalized = this.keyword.replace(/\s+/g, "");
    if (normalized.length >= 2) {
      // Create a pattern that matches the keyword with optional spaces/punctuation
      const escaped = normalized.split("").map(c => {
        // Escape special regex characters
        return c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      }).join("[\\s,，。！!？?、~]*");

      this.keywordPatterns.push(new RegExp(escaped, "i"));

      // Also add a fuzzy pattern for common misrecognitions
      if (normalized.startsWith("嘿") || normalized.startsWith("嗨")) {
        const suffix = normalized.slice(1);
        const escapedSuffix = suffix.split("").map(c => {
          return c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        }).join("[\\s,，。！!？?、~]*");
        this.keywordPatterns.push(new RegExp(`[嘿嗨黑喂][\\s,，。！!？?、~]*${escapedSuffix}`, "i"));
      }
    }

    log(`WakeWordMonitor: keyword="${this.keyword}", patterns=${this.keywordPatterns.length}`);
  }

  start(): void {
    this.state = "idle";
    if (!fs.existsSync(TEMP_DIR)) {
      fs.mkdirSync(TEMP_DIR, { recursive: true });
    }
    // Use tiny model for faster wake word detection
    // The accuracy loss is acceptable because we use fuzzy matching
    this.whisperModel = path.join(os.homedir(), "Models", "whisper", "ggml-tiny.bin");
    log(`WakeWordMonitor: started, keyword="${this.keyword}", model=${this.whisperModel}`);
  }

  stop(): void {
    this.pause();
    this.state = "paused";
  }

  pause(): void {
    this.state = "paused";
    this.audioBuffer = [];
    this.totalBytes = 0;
    this.vad.reset();
  }

  resume(): void {
    if (this.state === "paused") {
      this.state = "idle";
      this.audioBuffer = [];
      this.totalBytes = 0;
      this.vad.reset();
      log("WakeWordMonitor: resumed");
    }
  }

  feedPcm(buffer: Buffer): void {
    if (this.state === "paused") return;

    const vadEvent = this.vad.feed(buffer);

    if (this.state === "idle") {
      // Maintain a sliding window pre-roll buffer of 500ms (16000 bytes)
      this.preRollBuffer.push(buffer);
      let preRollBytes = this.preRollBuffer.reduce((sum, b) => sum + b.length, 0);
      while (preRollBytes > 16000 && this.preRollBuffer.length > 1) {
        preRollBytes -= this.preRollBuffer.shift()!.length;
      }

      if (vadEvent.speechStart) {
        this.state = "recording";
        this.audioBuffer = [...this.preRollBuffer];
        this.totalBytes = preRollBytes;
        this.preRollBuffer = [];
      }
    } else if (this.state === "recording") {
      this.audioBuffer.push(buffer);
      this.totalBytes += buffer.length;

      // Stop recording on silence or max length
      if (vadEvent.silenceEnd || this.totalBytes >= MAX_AUDIO_BYTES) {
        this.state = "idle";
        this.vad.reset();
        this.preRollBuffer = [];
        if (this.totalBytes >= MIN_AUDIO_BYTES) {
          this.processAudio();
        } else {
          this.audioBuffer = [];
          this.totalBytes = 0;
        }
      }
    }
  }

  private async processAudio(): Promise<void> {
    if (this.processing) {
      this.audioBuffer = [];
      this.totalBytes = 0;
      return;
    }

    this.processing = true;
    const audioData = Buffer.concat(this.audioBuffer);
    this.audioBuffer = [];
    this.totalBytes = 0;

    try {
      const text = await this.transcribeWithWhisper(audioData);
      if (text) {
        log(`WakeWordMonitor: whisper.cpp result="${text}"`);
        if (this.containsWakeWord(text)) {
          const command = this.extractCommand(text);
          log(`WakeWordMonitor: wake word detected! command="${command}"`);
          this.emit("wake", command);
        }
      }
    } catch (error) {
      log(`WakeWordMonitor: whisper error: ${error instanceof Error ? error.message : String(error)}`);
    }

    this.processing = false;
  }

  private async transcribeWithWhisper(audioData: Buffer): Promise<string> {
    const timestamp = Date.now();
    const wavPath = path.join(TEMP_DIR, `wake-${timestamp}.wav`);
    const outPath = path.join(TEMP_DIR, `wake-${timestamp}`);

    // Write WAV file with header
    const wav = this.toWav(audioData);
    fs.writeFileSync(wavPath, wav);

    // Determine language based on keyword
    const isChinese = /[一-鿿]/.test(this.keyword);
    const lang = isChinese ? "zh" : "en";

    // Build whisper command arguments
    // Use -of to specify output file path (without extension), -otxt to output as text
    const args = [
      "-m", this.whisperModel || getWhisperModelPath(),
      "-f", wavPath,
      "-l", lang,
      "--no-timestamps",
      "-t", "4",
      "-np",
      "-sns",
      "-otxt",
      "-of", outPath,
    ];

    const txtPath = outPath + ".txt";

    try {
      // Run whisper-cli and let it write output to file
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(WHISPER_CLI, args, {
          timeout: 10000,
        });

        proc.stderr.on("data", () => {}); // consume stderr

        proc.on("close", (code) => {
          if (code === 0) {
            resolve();
          } else {
            reject(new Error(`whisper-cli exited with code ${code}`));
          }
        });

        proc.on("error", (err) => {
          reject(err);
        });
      });

      // Read the output file with UTF-8 encoding
      let text = "";
      if (fs.existsSync(txtPath)) {
        text = fs.readFileSync(txtPath, "utf-8").trim();
        log(`WakeWordMonitor: read output file, length=${text.length}`);
      } else {
        log(`WakeWordMonitor: output file not found: ${txtPath}`);
      }

      // Clean up the output
      text = text.replace(/\[.*?\]/g, "").trim();
      log(`WakeWordMonitor: whisper result="${text}"`);
      return text;
    } finally {
      fs.promises.unlink(wavPath).catch(() => {});
      fs.promises.unlink(txtPath).catch(() => {});
    }
  }

  private toWav(pcm: Buffer): Buffer {
    const header = Buffer.alloc(44);
    const dataLength = pcm.length;
    header.write("RIFF", 0, "ascii");
    header.writeUInt32LE(dataLength + 36, 4);
    header.write("WAVE", 8, "ascii");
    header.write("fmt ", 12, "ascii");
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);          // PCM
    header.writeUInt16LE(1, 22);          // mono
    header.writeUInt32LE(SAMPLE_RATE, 24);
    header.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
    header.writeUInt16LE(2, 32);          // block align
    header.writeUInt16LE(16, 34);         // bits per sample
    header.write("data", 36, "ascii");
    header.writeUInt32LE(dataLength, 40);
    return Buffer.concat([header, pcm]);
  }

  private containsWakeWord(text: string): boolean {
    const normalized = text.replace(/[\s,，。！!？?、~""''']/g, "");

    // Log the actual whisper output for debugging
    log(`WakeWordMonitor: checking text="${text}" normalized="${normalized}"`);

    // Check for exact match first
    const keywordNormalized = this.keyword.replace(/[\s,，。！!？?、~""''']/g, "");
    if (normalized.includes(keywordNormalized) || text.includes(this.keyword)) {
      log(`WakeWordMonitor: exact match found for keyword="${this.keyword}"`);
      return true;
    }

    // Check patterns
    for (const pattern of this.keywordPatterns) {
      if (pattern.test(normalized) || pattern.test(text)) {
        log(`WakeWordMonitor: matched pattern ${pattern.source} for text="${text}"`);
        return true;
      }
    }

    // Fuzzy match for common whisper misrecognitions
    // whisper tiny/base models often confuse similar-sounding Chinese characters
    const fuzzyMap: Record<string, RegExp[]> = {
      "小爱": [/[小少][孩爱矮艾]/, /[小少][艾爱]/, /[小少]孩/],
      "大强": [/[大达打][强墙枪腔]/, /[大达打][墙枪腔]/],
      "同学": [/同[学雪穴靴]/, /童[学雪穴靴]/],
      "小米": [/[小少][米迷眯咪]/, /[小少][迷米]/],
      "嘿": [/[嘿嗨黑]/, /[嘿嗨]喂/],
    };

    // Check each part of the keyword against the whisper output
    const keywordParts = this.keyword.replace(/[嘿嗨喂,\s]/g, "").match(/[一-鿿]{2,}/g) || [];
    let matchedParts = 0;

    for (const part of keywordParts) {
      const partNormalized = part.replace(/[\s,，。！!？?、~""''']/g, "");
      // Direct match
      if (normalized.includes(partNormalized)) {
        matchedParts++;
        log(`WakeWordMonitor: direct match for part="${part}"`);
        continue;
      }
      // Fuzzy match
      const fuzzyPatterns = fuzzyMap[part] || [];
      for (const pattern of fuzzyPatterns) {
        if (pattern.test(normalized) || pattern.test(text)) {
          matchedParts++;
          log(`WakeWordMonitor: fuzzy match for part="${part}" with pattern=${pattern.source}`);
          break;
        }
      }
    }

    // Also check for "嘿" prefix separately (it's removed from keywordParts)
    if (this.keyword.startsWith("嘿") || this.keyword.startsWith("嗨")) {
      const heyPattern = /[嘿嗨黑]/;
      if (heyPattern.test(normalized) || heyPattern.test(text)) {
        matchedParts++;
        log(`WakeWordMonitor: fuzzy match for "嘿" prefix`);
      }
    }

    // If any part of the keyword is found (fuzzy), consider it a match
    // This is more lenient because whisper tiny/base models have poor Chinese accuracy
    if (matchedParts >= 1) {
      log(`WakeWordMonitor: wake word detected! ${matchedParts} parts matched`);
      return true;
    }

    return false;
  }

  private extractCommand(text: string): boolean | string {
    for (const pattern of this.keywordPatterns) {
      const match = text.match(pattern);
      if (match) {
        const idx = text.indexOf(match[0]);
        if (idx >= 0) {
          const remaining = text.slice(idx + match[0].length);
          return remaining.replace(/^[,，。！!？?、\s]+/, "").trim();
        }
      }
    }
    return "";
  }
}

export class VAD {
  private noiseFloor = 0.005; // adaptive noise baseline
  private speechStartMs = 0;
  private silenceEndMs = 2000;
  private inSpeech = false;
  private speechCounter = 0;
  private silenceCounter = 0;
  private frameCount = 0;

  constructor(silenceEndMs = 2000) {
    this.silenceEndMs = silenceEndMs;
  }

  feed(buffer: Buffer): { speechStart: boolean; silenceEnd: boolean } {
    const energy = this.calculateEnergy(buffer);
    const chunkMs = ((buffer.length / 2) / SAMPLE_RATE) * 1000;

    // Adaptive noise floor: only update when NOT in speech
    if (!this.inSpeech) {
      // Slowly adapt to background noise
      this.noiseFloor = this.noiseFloor * 0.97 + energy * 0.03;
    }
    // Threshold is 2x above noise floor, minimum 0.02
    const threshold = Math.max(this.noiseFloor * 2, 0.02);
    const isLoud = energy > threshold;

    this.frameCount++;
    if (this.frameCount % 50 === 0) {
      log(`VAD: energy=${energy.toFixed(4)} noiseFloor=${this.noiseFloor.toFixed(4)} threshold=${threshold.toFixed(4)} isLoud=${isLoud} inSpeech=${this.inSpeech}`);
    }

    if (!this.inSpeech) {
      if (isLoud) {
        this.speechCounter += chunkMs;
        this.silenceCounter = 0;
        if (this.speechCounter >= this.speechStartMs) {
          this.inSpeech = true;
          return { speechStart: true, silenceEnd: false };
        }
      } else {
        this.speechCounter = 0;
      }
      return { speechStart: false, silenceEnd: false };
    } else {
      if (isLoud) {
        this.silenceCounter = 0;
      } else {
        this.silenceCounter += chunkMs;
        if (this.silenceCounter >= this.silenceEndMs) {
          this.inSpeech = false;
          this.speechCounter = 0;
          this.silenceCounter = 0;
          return { speechStart: false, silenceEnd: true };
        }
      }
      return { speechStart: false, silenceEnd: false };
    }
  }

  reset(): void {
    this.inSpeech = false;
    this.speechCounter = 0;
    this.silenceCounter = 0;
    this.noiseFloor = 0.005;
  }

  private calculateEnergy(buffer: Buffer): number {
    let sum = 0;
    const samples = buffer.length / 2;
    if (samples === 0) return 0;
    for (let i = 0; i < buffer.length; i += 2) {
      const sample = buffer.readInt16LE(i);
      sum += Math.abs(sample);
    }
    return sum / samples / 32768;
  }
}
