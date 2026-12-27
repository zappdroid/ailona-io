"""Speech to words with timings. Prints JSON lines: stage, progress, then the words."""
import json, sys, wave
import numpy as np
def out(**k): print(json.dumps(k), flush=True)
path, model, lang = sys.argv[1], sys.argv[2], sys.argv[3] or None
out(stage="Loading the speech model")
# the editor always sends 16 kHz mono 16-bit WAV; reading it here avoids faster-whisper's PyAV decoder, which newer PyAV versions broke
with wave.open(path, "rb") as f:
    if (f.getframerate(), f.getnchannels(), f.getsampwidth()) != (16000, 1, 2): sys.exit("expected 16 kHz mono 16-bit WAV")
    sound = np.frombuffer(f.readframes(f.getnframes()), np.int16).astype(np.float32) / 32768
from faster_whisper import WhisperModel
m = WhisperModel(model, device="cpu", compute_type="int8")
out(stage="Listening")
segs, info = m.transcribe(sound, language=lang, word_timestamps=True, vad_filter=True, beam_size=3)
words = []
for i, s in enumerate(segs):
    for w in s.words or []:
        words.append(dict(w=w.word.strip(), s=round(w.start, 3), e=round(w.end, 3), seg=i))
    out(progress=min(.99, s.end / max(info.duration, .1)))
out(words=words, language=info.language)
