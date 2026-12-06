import json
import os
import tempfile
from pathlib import Path

from sarvamai import SarvamAI


# ==========================================
# VOICESCRIBE AI - AUDIO TRANSCRIPTION
# ==========================================

BASE_DIR = Path(__file__).resolve().parent

audio_path = (
    BASE_DIR / "recordings" / "complete-meeting.wav"
)

transcript_path = BASE_DIR / "transcript.txt"

temporary_transcript = BASE_DIR / "transcript.tmp"


# ==========================================
# TRANSCRIPTION FUNCTION
# ==========================================

def transcribe_recording():

    # Remove previous transcript to prevent
    # accidental reuse of old meeting content.

    transcript_path.unlink(missing_ok=True)
    temporary_transcript.unlink(missing_ok=True)

    try:

        # Validate audio recording.

        if not audio_path.is_file():
            raise FileNotFoundError(
                f"Recording not found: {audio_path}"
            )

        if audio_path.stat().st_size <= 44:
            raise ValueError(
                "The audio recording is empty."
            )

        print("Audio recording detected successfully!")

        print(
            "Audio file size:",
            audio_path.stat().st_size,
            "bytes"
        )

        # ==================================
        # CONNECT TO SARVAM AI
        # ==================================

        api_key = os.getenv("SARVAM_API_KEY")

        if not api_key:
            raise ValueError(
                "SARVAM_API_KEY is missing!"
            )

        client = SarvamAI(
            api_subscription_key=api_key
        )

        print("Sarvam API connected successfully!")

        # ==================================
        # CREATE TRANSCRIPTION JOB
        # ==================================

        print("Starting batch audio transcription...")

        job = client.speech_to_text_job.create_job(
            model="saaras:v4",
            mode="transcribe",
            language_code="en-IN",
            with_diarization=False
        )

        # Upload the recorded audio.

        job.upload_files(
            file_paths=[str(audio_path)]
        )

        print("Audio uploaded successfully!")

        # Start transcription.

        job.start()

        print(
            "Waiting for transcription to complete..."
        )

        job.wait_until_complete()

        # ==================================
        # VALIDATE TRANSCRIPTION RESULT
        # ==================================

        file_results = job.get_file_results()

        if not file_results.get("successful"):
            raise RuntimeError(
                f"Transcription failed: {file_results}"
            )

        print("Transcription completed successfully!")

        # ==================================
        # DOWNLOAD TRANSCRIPTION
        # ==================================

        with tempfile.TemporaryDirectory() as temp_dir:

            job.download_outputs(
                output_dir=temp_dir
            )

            json_files = sorted(
                Path(temp_dir).rglob("*.json")
            )

            if not json_files:
                raise FileNotFoundError(
                    "Transcript JSON not found."
                )

            if len(json_files) != 1:
                raise RuntimeError(
                    "Unexpected number of transcript files."
                )

            with open(
                json_files[0],
                "r",
                encoding="utf-8"
            ) as file:

                result = json.load(file)

        # ==================================
        # EXTRACT ENGLISH TRANSCRIPT
        # ==================================

        transcript = result.get("transcript", "")

        if not isinstance(transcript, str):
            raise ValueError(
                "Invalid transcript format."
            )

        transcript = transcript.strip()

        if not transcript:
            raise ValueError(
                "No speech was detected in the recording."
            )

        detected_language = (
            result.get("language_code")
            or "Not reported"
        )

        print(
            "\nDetected language:",
            detected_language
        )

        print("\nENGLISH TRANSCRIPTION:")
        print("-" * 50)
        print(transcript)
        print("-" * 50)

        # ==================================
        # SAVE TRANSCRIPT SAFELY
        # ==================================

        temporary_transcript.write_text(
            transcript,
            encoding="utf-8"
        )

        temporary_transcript.replace(
            transcript_path
        )

        print("\nTranscript saved successfully!")

        print(
            "Saved at:",
            transcript_path
        )

        return transcript

    except Exception as error:

        temporary_transcript.unlink(
            missing_ok=True
        )

        print(
            "\nTranscription failed:",
            str(error)
        )

        raise


# ==========================================
# RUN TRANSCRIPTION
# ==========================================

if __name__ == "__main__":
    transcribe_recording()