# The desktop's microphone: june-hearing CONFIG.json (docs/usage.org, "Speak to June at the computer"). Records from the
# default source and turns it into words on this computer, with the model the phone uses (Parakeet.kt). desktop/Hearing.qml
# runs it: loaded as the first recording starts, it is gone two minutes after the last.
# In: a line each, "start", "finish" (its words, please) or "cancel".
# Out: a JSON line each. {"ready": true} once sound comes in, {"level": 0..1} about fifteen times a second while recording,
# {"words": "..."} after finish, empty when nobody spoke, and {"failed": "why"}, after which it is idle again.
# The sound and the words stay in this process's memory. Nothing is written or logged.
# Parakeet TDT 0.6B v2 is by NVIDIA, CC BY 4.0; its ONNX export is the sherpa-onnx project's.
import json
import os
import re
import shutil
import subprocess
import sys
import threading

import numpy as np

RATE = 16000
# As on the phone: five minutes at most, and nothing under a third of a second is speech.
LONGEST, SHORTEST = 300 * RATE, RATE // 3
REST = 120
PIECE = RATE // 15

out = threading.Lock()


def tell(**message):
    with out:
        sys.stdout.write(json.dumps(message) + "\n")
        sys.stdout.flush()


class Words:
    """The model, loaded once, off the main thread."""

    def __init__(self, model):
        self.model, self.made, self.why = model, None, None
        self.thread = threading.Thread(target=self.load, daemon=True)
        self.thread.start()

    def load(self):
        try:
            import sherpa_onnx
            part = lambda name: f"{self.model}/{name}"
            self.made = sherpa_onnx.OfflineRecognizer.from_transducer(
                encoder=part("encoder.int8.onnx"), decoder=part("decoder.int8.onnx"), joiner=part("joiner.int8.onnx"),
                tokens=part("tokens.txt"), num_threads=min(4, os.cpu_count() or 1), model_type="nemo_transducer")
        except Exception as error:
            self.why = type(error).__name__

    def of(self, samples):
        self.thread.join()
        if self.made is None:
            raise RuntimeError("the recogniser did not start")
        said = []
        for piece in pieces(samples):
            stream = self.made.create_stream()
            stream.accept_waveform(RATE, piece)
            self.made.decode_stream(stream)
            said.append(stream.result.text.strip())
        return re.sub(r"\s+", " ", " ".join(said)).strip()


def pieces(samples, most=25 * RATE):
    """SAMPLES in parts the model can take, each cut at the quietest moment of its last five seconds."""
    while len(samples) > most:
        tail = samples[most - 5 * RATE:most]
        steps = tail[:len(tail) // 1600 * 1600].reshape(-1, 1600)
        cut = most - 5 * RATE + int(np.argmin(np.sqrt((steps ** 2).mean(axis=1)))) * 1600 + 800
        yield samples[:cut]
        samples = samples[cut:]
    if len(samples):
        yield samples


class Take:
    """One recording."""

    def __init__(self, recorder):
        self.sound, self.ended, self.quiet = [], None, True
        self.child = subprocess.Popen(recorder, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
        self.thread = threading.Thread(target=self.read, daemon=True)
        self.thread.start()

    def read(self):
        count = 0
        while piece := self.child.stdout.read(PIECE * 2):
            now = np.frombuffer(piece[:len(piece) // 2 * 2], np.int16).astype(np.float32) / 32768
            if not count:
                tell(ready=True)
            count += len(now)
            self.sound.append(now)
            loud = float(np.sqrt((now ** 2).mean())) if len(now) else 0.0
            self.quiet = self.quiet and loud < 0.004
            if self.ended is None:
                # Decibels, -60 to -15, as 0 to 1.
                tell(level=round(min(1.0, max(0.0, (20 * np.log10(loud + 1e-6) + 60) / 45)), 3))
            if count >= LONGEST:
                break
        if self.ended is None:
            tell(failed="The microphone stopped." if count < LONGEST else "That is as long as one recording can be.", kept=count >= SHORTEST)

    def end(self):
        self.ended = True
        self.child.terminate()
        self.thread.join(2)
        self.child.kill()
        self.child.wait()
        return np.concatenate(self.sound) if self.sound else np.zeros(0, np.float32)


def main():
    with open(sys.argv[1]) as file:
        config = json.load(file)
    # RECORDER is for tests.
    recorder = config.get("recorder") or [shutil.which("pw-record") or "pw-record", "--raw", "--rate", str(RATE), "--channels", "1", "--format", "s16", "--latency", "40ms", "--media-role", "Communication", "-"]
    words, take, rest = None, None, None

    def idle():
        os._exit(0)

    for line in sys.stdin:
        order = line.strip()
        if rest:
            rest.cancel()
        try:
            if order == "start":
                if take:
                    take.end()
                take = Take(recorder)
                words = words or Words(config["model"])
            elif order == "cancel" and take:
                take.end()
                take = None
            elif order == "finish" and take:
                sound, quiet = take.end(), take.quiet
                take = None
                tell(words="" if quiet or len(sound) < SHORTEST else words.of(sound))
        except Exception as error:
            take, words = None, words if words and words.made else None
            tell(failed="The microphone could not be opened." if isinstance(error, OSError) else "The words could not be made out.")
        if take is None:
            rest = threading.Timer(REST, idle)
            rest.daemon = True
            rest.start()
    if take:
        take.end()


main()
