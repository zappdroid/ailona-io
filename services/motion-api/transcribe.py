"""Speech to words with timings. Prints JSON lines: stage, progress, then the words."""
import json, sys
def out(**k): print(json.dumps(k), flush=True)
path, model, lang = sys.argv[1], sys.argv[2], sys.argv[3] or None
out(stage="Loading the speech model")
from faster_whisper import WhisperModel
m = WhisperModel(model, device="cpu", compute_type="int8")
out(stage="Listening")
segs, info = m.transcribe(path, language=lang, word_timestamps=True, vad_filter=True, beam_size=3)
words = []
for i, s in enumerate(segs):
    for w in s.words or []:
        words.append(dict(w=w.word.strip(), s=round(w.start, 3), e=round(w.end, 3), seg=i))
    out(progress=min(.99, s.end / max(info.duration, .1)))
out(words=words, language=info.language)
