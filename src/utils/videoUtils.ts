/**
 * Video Utilities
 *
 * This module handles the complex logic of rendering audio and cover art into a video file.
 * It uses the Web Audio API for spectrum analysis and the Canvas API for visual rendering.
 *
 * Use Cases:
 * - Exporting a generated song as a video file (WebM) for sharing on social media.
 * - Rendering dynamic audio spectrum visualizations.
 * - Overlaying synchronized lyrics on the video.
 */
import { SongResult } from '../../types';
import { parseTimedLyrics } from './lyricsUtils';
import { logFunctionCall } from './logger';

export type VideoResolution = '1080p' | '4k';

/**
 * Generates and downloads a video combining the song's audio, cover art, and optional lyrics.
 * @param result The song result object containing audio and image URLs.
 * @param withLyrics Whether to overlay synchronized lyrics on the video.
 * @param resolution The resolution of the exported video.
 * @param onProgress Callback function to report encoding progress (0-100).
 * @param onComplete Callback function executed when encoding finishes.
 */
export const handleDownloadVideo = async (
  result: SongResult,
  withLyrics: boolean,
  resolution: VideoResolution,
  onProgress: (progress: number) => void,
  onComplete: () => void
) => {
  logFunctionCall('handleDownloadVideo', { resultId: result.id, withLyrics, resolution });
  if (!result.audioUrl || !result.coverImageUrl) {
    onComplete();
    return;
  }

  const audio = new Audio(result.audioUrl);
  audio.crossOrigin = "anonymous";
  await new Promise(resolve => audio.onloadedmetadata = resolve);

  const is4K = resolution === '4k';
  const baseHeight = is4K ? 2160 : 1080;
  const canvasWidth = withLyrics ? (is4K ? 3840 : 1920) : baseHeight;
  const canvasHeight = baseHeight;
  
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  if (!ctx) {
    onComplete();
    return;
  }

  // Use high quality image smoothing
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = result.coverImageUrl;
  await new Promise(resolve => img.onload = resolve);

  const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
  const source = audioCtx.createMediaElementSource(audio);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 512; // Higher FFT for smoother spectrum
  const bufferLength = analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLength);

  const dest = audioCtx.createMediaStreamDestination();
  source.connect(analyser);
  analyser.connect(dest);

  const fps = 30;
  const stream = canvas.captureStream(fps);
  const combined = new MediaStream([...stream.getVideoTracks(), ...dest.stream.getAudioTracks()]);
  
  // Try to find the best supported codec
  const supportedCodecs = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];
  
  let mimeType = 'video/webm';
  for (const codec of supportedCodecs) {
    if (MediaRecorder.isTypeSupported(codec)) {
      mimeType = codec;
      break;
    }
  }

  // High bitrates for professional quality: 10Mbps for 1080p, 40Mbps for 4K
  const videoBitsPerSecond = is4K ? 40000000 : 10000000;
  
  const recorder = new MediaRecorder(combined, { 
    mimeType,
    videoBitsPerSecond,
    audioBitsPerSecond: 320000 // High quality audio
  });
  
  const chunks: Blob[] = [];

  recorder.ondataavailable = e => chunks.push(e.data);
  recorder.onstop = () => {
    const url = URL.createObjectURL(new Blob(chunks, { type: mimeType }));
    const link = document.createElement('a');
    link.href = url;
    const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
    link.download = `${result.title || 'Lyria'}_${resolution}_${withLyrics ? 'Lyrics' : 'Spectrum'}.${ext}`;
    link.click();
    onComplete();
  };

  const timedLyrics = withLyrics ? parseTimedLyrics(result.lyrics) : [];
  
  const workerCode = `
    let interval;
    self.onmessage = function(e) {
      if (e.data === 'start') {
        const intervalMs = 1000 / ${fps};
        interval = setInterval(() => self.postMessage('tick'), intervalMs);
      } else if (e.data === 'stop') {
        clearInterval(interval);
      }
    };
  `;
  const workerBlob = new Blob([workerCode], { type: 'application/javascript' });
  const workerUrl = URL.createObjectURL(workerBlob);
  const worker = new Worker(workerUrl);

  let lastProgress = -1;

  recorder.start();
  audio.play().catch(err => {
    console.error("Audio playback failed:", err);
    worker.postMessage('stop');
    worker.terminate();
    URL.revokeObjectURL(workerUrl);
    recorder.stop();
    audioCtx.close();
    onComplete();
  });

  const getWrappedLines = (context: CanvasRenderingContext2D, text: string, maxWidth: number): string[] => {
    const words = text.split(' ');
    const lines: string[] = [];
    let line = '';

    for (let n = 0; n < words.length; n++) {
      const testLine = line + words[n] + ' ';
      const metrics = context.measureText(testLine);
      const testWidth = metrics.width;
      if (testWidth > maxWidth && n > 0) {
        lines.push(line.trim());
        line = words[n] + ' ';
      } else {
        line = testLine;
      }
    }
    lines.push(line.trim());
    return lines;
  };

  const draw = () => {
    if (!ctx) return;

    // Clear and draw background
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const coverSize = canvasHeight;

    if (withLyrics) {
      ctx.filter = 'blur(60px) brightness(0.4)';
      ctx.drawImage(img, 0, 0, canvasWidth, canvasHeight);
      ctx.filter = 'none';
    }

    // Draw cover image
    ctx.drawImage(img, 0, 0, coverSize, coverSize);

    // Add a darker overlay for readability on the spectrum area
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(0, 0, coverSize, coverSize);

    // Get frequency data for spectrum
    analyser.getByteFrequencyData(dataArray);

    // Draw Spectrum Bars (more bars for higher res)
    const activeBuffer = dataArray.slice(0, dataArray.length * 0.8); // Focus on lower/mid frequencies
    const barWidth = (coverSize / activeBuffer.length);
    let barHeight;
    let x = 0;
    for (let i = 0; i < activeBuffer.length; i++) {
       // Logarithmic scaling for visual balance
      const value = activeBuffer[i];
      barHeight = (value / 255) * (canvasHeight * 0.3);

      const gradient = ctx.createLinearGradient(0, canvasHeight, 0, canvasHeight - barHeight);
      gradient.addColorStop(0, 'rgba(255, 45, 85, 0.9)');
      gradient.addColorStop(1, 'rgba(175, 82, 222, 0.9)');

      ctx.fillStyle = gradient;
      ctx.fillRect(x, canvasHeight - barHeight, barWidth - (is4K ? 4 : 2), barHeight);
      x += barWidth;
    }

    // Draw Lyrics if enabled
    if (withLyrics && timedLyrics.length > 0) {
      const currentTime = audio.currentTime;
      let currentLine = "";
      for (let i = timedLyrics.length - 1; i >= 0; i--) {
        if (currentTime >= timedLyrics[i].time) {
          currentLine = timedLyrics[i].text;
          break;
        }
      }

      if (currentLine) {
        const fontSize = is4K ? 120 : 64;
        const lineSpacing = is4K ? 150 : 80;
        
        ctx.font = `bold ${fontSize}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const maxWidth = canvasWidth - coverSize - (is4K ? 200 : 100);
        const lines = getWrappedLines(ctx, currentLine, maxWidth);
        const totalHeight = lines.length * lineSpacing;
        let startY = canvasHeight / 2 - totalHeight / 2 + lineSpacing / 2;

        ctx.shadowColor = 'rgba(0,0,0,0.5)';
        ctx.shadowBlur = is4K ? 20 : 10;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 4;
        
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        ctx.lineWidth = is4K ? 12 : 8;
        ctx.fillStyle = 'white';

        const centerX = coverSize + (canvasWidth - coverSize) / 2;

        for (const line of lines) {
          ctx.strokeText(line, centerX, startY);
          ctx.fillText(line, centerX, startY);
          startY += lineSpacing;
        }
        
        // Reset shadow
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
      }
    }

    // Update progress
    if (audio.duration) {
      const currentProgress = Math.round((audio.currentTime / audio.duration) * 100);
      if (currentProgress !== lastProgress) {
        lastProgress = currentProgress;
        onProgress(currentProgress);
      }
    }

    if (audio.paused && audio.currentTime >= audio.duration) {
      worker.postMessage('stop');
      return;
    }
  };

  worker.onmessage = () => {
    draw();
  };

  worker.postMessage('start');
  audio.onended = () => { 
    worker.postMessage('stop');
    worker.terminate();
    URL.revokeObjectURL(workerUrl);
    recorder.stop(); 
    audioCtx.close(); 
  };
};
