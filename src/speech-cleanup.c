/* Cleans June's synthesized voice (src/synthesis.ts): 24 kHz mono s16le on stdin, the same number of samples on
 * stdout, aligned with the input. A 70 Hz high pass, RNNoise blended by its own voice detection (half in speech, all
 * of it in pauses), then a soft downward expander below -42 dBFS. It works in 10 ms frames, 21.3 ms behind its input,
 * and the result does not depend on how the bytes arrive. */
#include <math.h>
#include <rnnoise.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

/* DELAY is both resamplers and RNNoise's two frames, in samples at 24 kHz. */
enum { FRAME = 240, WIDE = 2 * FRAME, TAPS = 65, DELAY = 512 };
#define RATE 24000.0

static double taps[TAPS];

/* One frame at 48 kHz through the low pass. The history carries it across frames. */
static void convolve(double *history, const double *in, double *out, double gain) {
	double line[TAPS - 1 + WIDE];
	memcpy(line, history, (TAPS - 1) * sizeof *line);
	memcpy(line + TAPS - 1, in, WIDE * sizeof *line);
	for (int i = 0; i < WIDE; i++) {
		double sum = 0;
		for (int k = 0; k < TAPS; k++) sum += taps[k] * line[TAPS - 1 + i - k];
		out[i] = gain * sum;
	}
	memcpy(history, line + WIDE, (TAPS - 1) * sizeof *line);
}

static double bessel(double x) {
	double sum = 1, term = 1;
	for (int k = 1; k < 40; k++) sum += term *= (x / (2 * k)) * (x / (2 * k));
	return sum;
}

/* Windowed-sinc low pass between 24 and 48 kHz: flat to 11 kHz, 32 samples of delay at 48 kHz each way. */
static void design(void) {
	double total = 0, mid = (TAPS - 1) / 2.0;
	for (int i = 0; i < TAPS; i++) {
		double t = i - mid, sinc = t == 0 ? 0.475 : sin(M_PI * 0.475 * t) / (M_PI * t);
		taps[i] = sinc * bessel(6 * sqrt(1 - t / mid * (t / mid)));
		total += taps[i];
	}
	for (int i = 0; i < TAPS; i++) taps[i] /= total;
}

/* Second-order Butterworth high pass at 70 Hz. */
typedef struct { double x1, x2, y1, y2; } Pass;
static double high_pass(Pass *p, double x) {
	static double b, a1, a2;
	if (b == 0) {
		double k = tan(M_PI * 70 / RATE), n = 1 / (1 + M_SQRT2 * k + k * k);
		b = n, a1 = 2 * (k * k - 1) * n, a2 = (1 - M_SQRT2 * k + k * k) * n;
	}
	double y = b * (x - 2 * p->x1 + p->x2) - a1 * p->y1 - a2 * p->y2;
	p->x2 = p->x1, p->x1 = x, p->y2 = p->y1, p->y1 = y;
	return y;
}

/* 2.5:1 below -42 dBFS, at most 14 dB, opening in 4 ms and closing over 55 ms. */
static double expand(double x) {
	static Pass pass;
	static double power, gain = 1;
	x = high_pass(&pass, x);
	power += (1 - exp(-1 / (0.006 * RATE))) * (x * x - power);
	double below = -42 - 10 * log10(fmax(power, 1e-16));
	double target = below > 0 ? pow(10, -fmin(14, below * 0.6) / 20) : 1;
	gain += (1 - exp(-1 / ((target > gain ? 0.004 : 0.055) * RATE))) * (target - gain);
	return x * gain;
}

int main(void) {
	DenoiseState *state = rnnoise_create(NULL);
	if (!state || rnnoise_get_frame_size() != WIDE) return 1;
	design();
	double up[TAPS - 1] = {0}, down[TAPS - 1] = {0}, dry[2][WIDE] = {0}, voice = 0;
	Pass pass = {0};
	long read = 0, made = 0, written = 0;
	for (int ended = 0; !ended || written < read;) {
		int16_t pcm[FRAME] = {0};
		if (!ended) {
			size_t n = fread(pcm, sizeof *pcm, FRAME, stdin);
			read += (long)n;
			if (n < FRAME) {
				if (ferror(stdin)) return 1;
				/* Silence pushes out the samples still inside the filters. */
				ended = 1;
			}
		}
		double wide[WIDE] = {0}, mixed[WIDE];
		for (int i = 0; i < FRAME; i++) wide[2 * i] = high_pass(&pass, pcm[i] / 32768.0);
		convolve(up, wide, wide, 2);
		float in[WIDE], out[WIDE];
		for (int i = 0; i < WIDE; i++) in[i] = (float)(wide[i] * 32768);
		double heard = rnnoise_process_frame(state, out, in);
		voice += (heard > voice ? 0.7 : 0.15) * (heard - voice);
		/* RNNoise answers two frames late, so blend it with the input from two frames ago. */
		double wet = 1 - 0.5 * voice;
		for (int i = 0; i < WIDE; i++) mixed[i] = wet * (out[i] / 32768.0) + (1 - wet) * dry[0][i];
		memcpy(dry[0], dry[1], sizeof dry[0]);
		memcpy(dry[1], wide, sizeof dry[1]);
		convolve(down, mixed, mixed, 1);
		int16_t clean[FRAME];
		int n = 0;
		for (int i = 0; i < FRAME; i++) {
			if (made++ < DELAY || (ended && written + n >= read)) continue;
			clean[n++] = (int16_t)lrint(fmax(-32768, fmin(32767, expand(mixed[2 * i]) * 32768)));
		}
		if (n && (fwrite(clean, sizeof *clean, (size_t)n, stdout) != (size_t)n || fflush(stdout))) return 1;
		written += n;
	}
	rnnoise_destroy(state);
	return 0;
}
