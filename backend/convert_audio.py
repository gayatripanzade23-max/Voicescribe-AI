import subprocess
from pathlib import Path
import imageio_ffmpeg

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_INPUT = BASE_DIR / "recordings" / "complete-meeting.webm"
DEFAULT_OUTPUT = BASE_DIR / "recordings" / "complete-meeting.wav"


def convert_audio(input_path: Path = DEFAULT_INPUT, output_path: Path = DEFAULT_OUTPUT) -> Path:
    input_path = Path(input_path)
    output_path = Path(output_path)
    if not input_path.exists():
        raise FileNotFoundError(f"Recording not found: {input_path}")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    subprocess.run([
        ffmpeg, "-y", "-i", str(input_path), "-vn",
        "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(output_path)
    ], check=True, capture_output=True, text=True)
    return output_path


if __name__ == "__main__":
    converted = convert_audio()
    print("Audio converted successfully!")
    print("WAV saved at:", converted)

def validate_audio(path):
    import wave, array, math
    with wave.open(str(path), 'rb') as w:
        if w.getnframes() < w.getframerate():
            raise ValueError('Recording is too short. Record at least a few seconds of speech.')
        active = 0
        while True:
            raw = w.readframes(1600)
            if not raw: break
            samples = array.array('h', raw)
            if samples and math.sqrt(sum(x*x for x in samples)/len(samples)) >= 50:
                active += len(samples)
        if active < 3200:
            raise ValueError('Recording is silent or too quiet. Check microphone and shared tab audio.')
