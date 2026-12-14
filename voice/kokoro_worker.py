"""Persistent Kokoro TTS worker. Reads JSON lines on stdin, writes JSON lines on stdout.
in:  {"id": "...", "text": "...", "out": "/path/line.wav", "voice": "af_heart", "speed": 1.1}
out: {"id": "...", "ok": true, "duration": 2.41}  or  {"id": "...", "ok": false, "error": "..."}
"""
import json, os, sys
import soundfile as sf
from kokoro_onnx import Kokoro

models = sys.argv[1]
k = Kokoro(os.path.join(models, "kokoro.onnx"), os.path.join(models, "voices.bin"))
print(json.dumps({"ready": True}), flush=True)
for raw in sys.stdin:
    try:
        req = json.loads(raw)
        samples, sr = k.create(req["text"], voice=req.get("voice", "af_heart"), speed=float(req.get("speed", 1.1)), lang="en-us")
        sf.write(req["out"], samples, sr)
        print(json.dumps({"id": req["id"], "ok": True, "duration": len(samples) / sr}), flush=True)
    except Exception as e:  # keep the worker alive
        print(json.dumps({"id": req.get("id") if isinstance(req, dict) else None, "ok": False, "error": str(e)}), flush=True)
