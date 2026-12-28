# June's local Pocket TTS voice: june-pocket-voice CONFIG.json (docs/usage.org, "A voice on this computer").
# Stays loaded between replies and streams each one as it is made. src/pocket.ts runs it for the listening client.
# In: a JSON line {"id": N, "text": "..."} per request. A newer request, or one with no text, cancels the one before.
# {"id": N, "as": {"text": "...", "voice": "/path/to/ID.wav"}} speaks in another voice, and "pcm" (24 kHz mono s16 in
# base64) in place of "voice" in one that is only being tried. An older worker finds no text there, and never says those
# words in June's voice. This one opens with an empty frame of id 0xffffffff, to tell the two apart.
# Out: 8-byte headers (id, length) with 24 kHz mono s16 audio, 80 ms each; length 0 ends a reply, -1 is a failure.
# The words, the voice and the voice's conditioning stay in this process's memory. Nothing is written or logged.
# Pocket TTS is by Kyutai, CC BY 4.0; its ONNX export is KevinAHM's.
import base64
import json
import math
import os
import re
import struct
import sys
import threading
import time
import wave

import numpy as np
import onnxruntime as ort
import sentencepiece

# The approved recipe: five flow steps, temperature 0.7, 5 ms fades on sentence edges and 150 ms between sentences.
# Nothing fixes the randomness: the same words come out a little differently each time, as a person's would.
STEPS, TEMPERATURE = 5, 0.7
RATE, SAMPLES, FPS = 24000, 1920, 12.5
FADE = 0.5 * (1 - np.cos(np.linspace(0, np.pi, 120, dtype=np.float32)))
PAUSE = b"\0" * int(RATE * 0.15) * 2
# Speech longer than June's 30-second limit for one part is a runaway. Never get more than this far ahead of playback.
LONGEST, AHEAD = 30, 2.0
# How many voices beside June's stay ready, at about 50 MB each. The one heard longest ago goes first.
OTHERS = 4


class Voice:
    def __init__(self, model, reference):
        self.model = model
        with open(f"{model}/bundle.json") as f:
            self.bundle = json.load(f)
        options = ort.SessionOptions()
        options.intra_op_num_threads = min(4, os.cpu_count() or 1)
        options.inter_op_num_threads = 1
        options.log_severity_level = 4
        # Waiting threads otherwise spin: four times the CPU, and slower audio beside other work.
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")

        def session(name):
            return ort.InferenceSession(f"{model}/{name}.onnx", options, providers=["CPUExecutionProvider"])

        self.session = session
        self.tokens = sentencepiece.SentencePieceProcessor(model_file=f"{model}/{self.bundle['tokenizer_file']}")
        self.text, self.main = session("text_conditioner"), session("flow_lm_main_int8")
        self.flow, self.decoder = session("flow_lm_flow_int8"), session("mimi_decoder_int8")
        self.nothing = np.empty((1, 0, self.bundle["latent_dim"]), np.float32)
        self.silent = np.empty((1, 0, self.bundle["conditioning_dim"]), np.float32)
        self.june = self.hear(self.samples(reference))
        self.others = {}

    @staticmethod
    def samples(reference):
        with wave.open(reference, "rb") as w:
            if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (RATE, 1, 2) or w.getnframes() > 30 * RATE:
                raise ValueError("reference")
            return w.readframes(w.getnframes())

    def hear(self, pcm):
        """The model's state after hearing a voice, which is all a voice is: every sentence starts from it."""
        audio = np.frombuffer(pcm, "<i2").astype(np.float32) / 32768
        # The encoder is needed once a voice, and takes more memory than everything else together while it is loaded.
        heard = self.session("mimi_encoder").run(["latents"], {"audio": audio.reshape(1, 1, -1)})[0]
        if self.bundle.get("insert_bos_before_voice"):
            start = np.load(f"{self.model}/{self.bundle['bos_before_voice_file']}").astype(np.float32)
            heard = np.concatenate([start, heard], axis=1)
        return self.step(self.nothing, heard, self.fresh("flow_lm_state_manifest"))[2]

    def start(self, path=None, pcm=None):
        """Where a sentence in June's voice starts, or in the one recorded at PATH (its content never changes) or in PCM."""
        if pcm is not None:
            return self.hear(base64.b64decode(pcm))
        if path is None:
            return self.june
        state = self.others.pop(path, None) or self.hear(self.samples(path))
        while len(self.others) >= OTHERS:
            del self.others[next(iter(self.others))]
        self.others[path] = state
        return state

    def fresh(self, manifest):
        fill = {"nan": np.nan, "ones": 1}
        return {e["input_name"]: np.full(e["shape"], fill.get(e["fill"], 0), e["dtype"]) for e in self.bundle[manifest]}

    def step(self, sequence, text, state):
        out = self.main.run(None, {"sequence": sequence, "text_embeddings": text, **state})
        return out[0], out[1], dict(zip(state, out[2:]))

    def sentence(self, text, start):
        rng, size = np.random.default_rng(), self.bundle["latent_dim"]
        ids = np.array([self.tokens.encode(text)], np.int64)
        words = self.text.run(["embeddings"], {"token_ids": ids})[0]
        state = self.step(self.nothing, words, start)[2]
        decoding = self.fresh("mimi_state_manifest")
        latent = np.full((1, 1, size), np.nan, np.float32)
        # Kyutai's own limit for a sentence that never signals its end.
        last = math.ceil((ids.size / 3 + 2) * FPS) - 1
        ending = False
        for frame in range(last + 1):
            mood, ended, state = self.step(latent, self.silent, state)
            if not ending and ended[0, 0] > -4:
                ending, last = True, min(last, frame + 3)
            x = rng.normal(0, math.sqrt(TEMPERATURE), (1, size)).astype(np.float32)
            for i in range(STEPS):
                s, t = (np.array([[(i + n) / STEPS]], np.float32) for n in (0, 1))
                x = x + self.flow.run(["flow_dir"], {"c": mood, "s": s, "t": t, "x": x})[0] * (1 / STEPS)
            latent = x.reshape(1, 1, size)
            out = self.decoder.run(None, {"latent": latent, **decoding})
            decoding = dict(zip(decoding, out[1:]))
            pcm = out[0].reshape(-1).copy()
            if frame == 0:
                pcm[:120] *= FADE
            if frame == last:
                pcm[-120:] *= FADE[::-1]
            yield (np.clip(pcm, -1, 1) * 32767).astype("<i2").tobytes()
            if frame == last:
                return


def main():
    out = sys.stdout.buffer
    changed = threading.Condition()
    wanted = None  # The newest request, replaced as soon as another line arrives, even in the middle of a sentence.

    def send(request, pcm=b"", failed=False):
        out.write(struct.pack("<Ii", request["id"], -1 if failed else len(pcm)) + pcm)
        out.flush()

    def read():
        nonlocal wanted
        for line in sys.stdin.buffer:
            with changed:
                wanted = json.loads(line)
                changed.notify()
        os._exit(0)

    send({"id": 0xFFFFFFFF})
    threading.Thread(target=read, daemon=True).start()
    with open(sys.argv[1]) as f:
        config = json.load(f)
    voice = Voice(config["model"], config["reference"])
    done = None
    while True:
        with changed:
            changed.wait_for(lambda: wanted is not done)
            request = done = wanted
        said = request.get("as", request)
        if not said.get("text"):
            continue
        try:
            start = voice.start(said.get("voice"), said.get("pcm"))
            began, made = None, 0.0
            sentences = [s for s in re.split(r"(?<=[.!?])\s+", said["text"].strip()) if s]
            for n, text in enumerate(sentences):
                for i, pcm in enumerate(voice.sentence(text, start)):
                    if n and not i:
                        pcm = PAUSE + pcm
                    began = began or time.monotonic()
                    made += len(pcm) / 2 / RATE
                    if made > LONGEST:
                        raise ValueError("too long")
                    if wanted is not request:
                        break
                    send(request, pcm)
                    with changed:
                        changed.wait_for(lambda: wanted is not request, max(0, began + made - AHEAD - time.monotonic()))
                if wanted is not request:
                    break
            else:
                send(request)
        except Exception:
            send(request, failed=True)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except (Exception, KeyboardInterrupt):
        # A traceback would name private paths.
        sys.exit(1)
