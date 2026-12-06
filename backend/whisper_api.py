import argparse
import logging
import os
import platform
import time
from pathlib import Path

# ==========================================
# VOICESCRIBE AI - WHISPER TRANSCRIPTION
# ==========================================

BASE_DIR = Path(__file__).resolve().parent

RECORDINGS_FOLDER = BASE_DIR / "recordings"
AUDIO_PATH = RECORDINGS_FOLDER / "complete-meeting.wav"
TRANSCRIPT_PATH = BASE_DIR / "transcript.txt"

MLX_MODEL = "mlx-community/whisper-large-v3-turbo"
WINDOWS_MODEL = "large-v3-turbo"

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s"
)

logger = logging.getLogger(__name__)

# ==========================================
# TECHNICAL VOCABULARY
# ==========================================

INITIAL_PROMPT = (
    "VoiceScribe AI, Google Meet, Chrome extension, "
    "frontend, backend, transcription, Whisper, "
    "Gemini, Sarvam AI, Flask, API integration, "
    "meeting summary, action items, project development."
)

# ==========================================
# AUDIO VALIDATION
# ==========================================

def validate_audio(audio_path):

    audio_path = Path(audio_path).resolve()

    if not audio_path.is_file():
        raise FileNotFoundError(
            f"Audio file not found: {audio_path}"
        )

    if audio_path.stat().st_size <= 44:
        raise ValueError(
            "Audio file is empty or invalid."
        )

    return audio_path


# ==========================================
# APPLE SILICON - MLX WHISPER
# ==========================================

def transcribe_with_mlx(audio_path, language=None):

    import mlx_whisper

    logger.info("Using MLX Whisper on Apple Silicon.")

    result = mlx_whisper.transcribe(
        str(audio_path),
        path_or_hf_repo=MLX_MODEL,
        language=language,
        task="transcribe",
        temperature=0.0,
        initial_prompt=INITIAL_PROMPT,
        verbose=False
    )

    return {
        "text": result.get("text", "").strip(),
        "language": result.get("language", "unknown"),
        "engine": "mlx-whisper"
    }


# ==========================================
# WINDOWS / OTHER SYSTEMS - FASTER WHISPER
# ==========================================

def transcribe_with_faster_whisper(
    audio_path,
    language=None
):

    from faster_whisper import WhisperModel

    logger.info("Using Faster Whisper.")

    model = WhisperModel(
        WINDOWS_MODEL,
        device="cpu",
        compute_type="int8"
    )

    segments, info = model.transcribe(
        str(audio_path),
        language=language,
        task="transcribe",
        temperature=0.0,
        initial_prompt=INITIAL_PROMPT,
        beam_size=5,
        vad_filter=True
    )

    transcript = " ".join(
        segment.text.strip()
        for segment in segments
    ).strip()

    return {
        "text": transcript,
        "language": info.language,
        "engine": "faster-whisper"
    }


# ==========================================
# AUTOMATIC PLATFORM DETECTION
# ==========================================

def is_apple_silicon():

    return (
        platform.system() == "Darwin"
        and platform.machine().lower()
        in ("arm64", "aarch64")
    )


# ==========================================
# SAVE TRANSCRIPT SAFELY
# ==========================================

def save_transcript(transcript):

    temporary_path = TRANSCRIPT_PATH.with_suffix(".tmp")

    temporary_path.write_text(
        transcript,
        encoding="utf-8"
    )

    os.replace(
        temporary_path,
        TRANSCRIPT_PATH
    )

    logger.info(
        "Transcript saved: %s",
        TRANSCRIPT_PATH
    )


# ==========================================
# MAIN TRANSCRIPTION FUNCTION
# ==========================================

def transcribe_recording(
    audio_path=AUDIO_PATH,
    language=None
):

    start_time = time.time()

    # Prevent old transcripts from being reused.

    TRANSCRIPT_PATH.unlink(missing_ok=True)

    TRANSCRIPT_PATH.with_suffix(
        ".tmp"
    ).unlink(missing_ok=True)

    audio_path = validate_audio(audio_path)

    logger.info("Starting Whisper transcription.")
    logger.info("Audio file: %s", audio_path)

    logger.info(
        "Language: %s",
        language or "Automatic detection"
    )

    # Select the correct transcription engine.

    if is_apple_silicon():

        result = transcribe_with_mlx(
            audio_path,
            language
        )

    else:

        result = transcribe_with_faster_whisper(
            audio_path,
            language
        )

    transcript = result["text"]

    if not transcript:

        raise RuntimeError(
            "Whisper returned an empty transcript. "
            "Check the audio recording."
        )

    save_transcript(transcript)

    elapsed = round(
        time.time() - start_time,
        2
    )

    logger.info(
        "Detected language: %s",
        result["language"]
    )

    logger.info(
        "Transcription engine: %s",
        result["engine"]
    )

    logger.info(
        "Processing time: %s seconds",
        elapsed
    )

    return transcript


# ==========================================
# STANDALONE TESTING
# ==========================================

if __name__ == "__main__":

    parser = argparse.ArgumentParser(
        description="VoiceScribe AI Whisper Transcription"
    )

    parser.add_argument(
        "--audio",
        default=str(AUDIO_PATH),
        help="Path to the audio recording"
    )

    parser.add_argument(
        "--language",
        default=None,
        help="Language code, or omit for auto detection"
    )

    args = parser.parse_args()

    try:

        transcript = transcribe_recording(
            audio_path=args.audio,
            language=args.language
        )

        print("\n" + "=" * 50)
        print("VOICESCRIBE AI - WHISPER TRANSCRIPT")
        print("=" * 50 + "\n")

        print(transcript)

        print("\n" + "=" * 50)
        print("TRANSCRIPTION COMPLETED SUCCESSFULLY")
        print("=" * 50)

    except Exception as error:

        logger.exception(
            "Transcription failed: %s",
            error
        )

        raise SystemExit(1)