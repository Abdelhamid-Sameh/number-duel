// Short sounds made in the browser, so there are no audio files to download. Off until turned on.
type Sound = "write" | "submit" | "result" | "win";

const NOTES: Record<Sound, number[]> = {
  write: [1400],
  submit: [440, 660],
  result: [520],
  win: [523, 659, 784, 1047],
};

let context: AudioContext | null = null;

export function isSoundOn(): boolean {
  return localStorage.getItem("sound") === "on";
}

export function setSound(on: boolean): void {
  localStorage.setItem("sound", on ? "on" : "off");
  if (on) play("result");
}

export function play(sound: Sound): void {
  if (!isSoundOn()) return;
  context ??= new AudioContext();
  void context.resume(); // phones pause audio when the page goes to the background
  const length = sound === "write" ? 0.03 : 0.09;
  NOTES[sound].forEach((frequency, i) => {
    const start = context!.currentTime + i * length;
    const volume = context!.createGain();
    volume.gain.setValueAtTime(0.08, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + length);
    const tone = context!.createOscillator();
    tone.type = "triangle";
    tone.frequency.value = frequency;
    tone.connect(volume).connect(context!.destination);
    tone.start(start);
    tone.stop(start + length);
  });
}
