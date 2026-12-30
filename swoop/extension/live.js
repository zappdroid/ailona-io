// Gemini Live API client (raw WebSocket) + microphone and speaker helpers.
// Docs: ai.google.dev/gemini-api/docs/live-api/get-started-websocket and ai.google.dev/api/live

const WS_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const WS_URL_TOKEN = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

export function b64FromBuffer(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function bufferFromB64(b64) {
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

export class GeminiLive extends EventTarget {
  constructor({ apiKey, token, model, system, tools, voice, wsUrl }) {
    super();
    Object.assign(this, { apiKey, token, model, system, tools, voice, wsUrl });
    this.ws = null;
    this.ready = false;
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  connect() {
    return new Promise((resolve, reject) => {
      const url = this.wsUrl ? this.wsUrl : this.token ? `${WS_URL_TOKEN}?access_token=${encodeURIComponent(this.token)}` : `${WS_URL}?key=${encodeURIComponent(this.apiKey)}`;
      const ws = this.ws = new WebSocket(url);
      let settled = false;
      const fail = msg => { if (!settled) { settled = true; reject(new Error(msg)); } };
      const timer = setTimeout(() => fail('Gemini did not answer in 15 s. Check the API key and model name in Settings.'), 15000);
      ws.onopen = () => {
        const model = this.model.startsWith('models/') ? this.model : 'models/' + this.model;
        const setup = {
          model,
          generationConfig: {
            responseModalities: ['AUDIO'],
            ...(this.voice ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: this.voice } } } } : {})
          },
          systemInstruction: { parts: [{ text: this.system }] },
          tools: [{ functionDeclarations: this.tools }],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: { slidingWindow: {} }
        };
        ws.send(JSON.stringify({ setup }));
      };
      ws.onmessage = async ev => {
        let msg;
        try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text()); } catch { return; }
        if (msg.setupComplete) {
          clearTimeout(timer); this.ready = true;
          if (!settled) { settled = true; resolve(); }
          return;
        }
        this.handle(msg);
      };
      ws.onerror = () => fail('Could not connect to Gemini Live.');
      ws.onclose = ev => {
        clearTimeout(timer);
        this.ready = false;
        const reason = ev.reason || (ev.code === 1000 ? 'Session ended' : 'Connection closed (' + ev.code + ')');
        fail(reason);
        this.emit('close', { code: ev.code, reason });
      };
    });
  }

  handle(msg) {
    const sc = msg.serverContent;
    if (sc) {
      if (sc.interrupted) this.emit('interrupted');
      for (const part of sc.modelTurn?.parts || []) {
        if (part.inlineData?.data && /audio/.test(part.inlineData.mimeType || 'audio')) this.emit('audio', bufferFromB64(part.inlineData.data));
        else if (part.text) this.emit('text', part.text);
      }
      if (sc.inputTranscription?.text) this.emit('heard', sc.inputTranscription.text);
      if (sc.outputTranscription?.text) this.emit('said', sc.outputTranscription.text);
      if (sc.turnComplete) this.emit('turnComplete');
    }
    if (msg.toolCall) this.emit('toolCall', msg.toolCall.functionCalls || []);
    if (msg.toolCallCancellation) this.emit('toolCancel', msg.toolCallCancellation.ids || []);
    if (msg.goAway) this.emit('goAway', msg.goAway);
  }

  send(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }
  sendAudio(buf) { this.send({ realtimeInput: { audio: { data: b64FromBuffer(buf), mimeType: 'audio/pcm;rate=16000' } } }); }
  sendFrame(b64) { this.send({ realtimeInput: { video: { data: b64, mimeType: 'image/jpeg' } } }); }
  sendText(text) { this.send({ realtimeInput: { text } }); }
  // Adds background context to the conversation without asking for a reply.
  sendContext(text) { this.send({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: false } }); }
  sendToolResponses(functionResponses) { this.send({ toolResponse: { functionResponses } }); }
  close() { try { this.ws && this.ws.close(1000); } catch {} this.ready = false; }
}

export class Mic {
  constructor(onChunk, onLevel) { this.onChunk = onChunk; this.onLevel = onLevel; this.on = false; }
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.ctx = new AudioContext();
    await this.ctx.audioWorklet.addModule('audio-worklet.js');
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'swoop-mic');
    this.node.port.onmessage = e => { if (this.on) { this.onChunk(e.data.pcm); this.onLevel && this.onLevel(e.data.level); } };
    src.connect(this.node);
    this.on = true;
  }
  stop() {
    this.on = false;
    this.stream && this.stream.getTracks().forEach(t => t.stop());
    this.ctx && this.ctx.close().catch(() => {});
    this.stream = this.ctx = this.node = null;
  }
}

export class Speaker {
  constructor() { this.ctx = null; this.at = 0; this.sources = new Set(); this.muted = false; }
  ensure() { if (!this.ctx) this.ctx = new AudioContext({ sampleRate: 24000 }); if (this.ctx.state === 'suspended') this.ctx.resume(); }
  play(buf) {
    if (this.muted) return;
    this.ensure();
    const pcm = new Int16Array(buf);
    const audio = this.ctx.createBuffer(1, pcm.length, 24000);
    const ch = audio.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const src = this.ctx.createBufferSource();
    src.buffer = audio; src.connect(this.ctx.destination);
    this.at = Math.max(this.at, this.ctx.currentTime + 0.03);
    src.start(this.at);
    this.at += audio.duration;
    this.sources.add(src); src.onended = () => this.sources.delete(src);
  }
  get speaking() { return this.ctx && this.at > this.ctx.currentTime; }
  flush() { this.sources.forEach(s => { try { s.stop(); } catch {} }); this.sources.clear(); if (this.ctx) this.at = this.ctx.currentTime; }
}
