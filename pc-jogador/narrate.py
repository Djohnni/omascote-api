"""Google Cloud TTS for a single 10 s local clip. No account credentials in jobs."""
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import wave
from array import array
from math import log10

MODEL = "gemini-3.8-flash-lite-tts"
PROFILE = {
    "J": ("Algenib", "Locutor de estádio. Grito de festa na entrada do atleta! Voz de peito, rouca, potente, sorridente. Grande ênfase no nome no final."),
    "M": ("Algenib", "Voz cinematográfica grave, íntima e tensa no início, subindo com força até anunciar o nome do time."),
    "P": ("Kore", "Narradora de futebol vibrante em chamada de televisão brasileira, velocidade ágil, dicção clara na data e nos nomes dos times."),
    "E": ("Charon", "Voz encorpada de documentário esportivo, orgulho e emoção crescendo no nome do clube. Dicção natural carioca."),
}
GENERIC = {
    "J": "A torcida já tá de pé! Olha quem vem aí pra brilhar com essa camisa!",
    "M": "Tem uma fera à solta. E ela veste a nossa camisa!",
    "P": "O confronto tá marcado! Chama a galera e vem torcer com a gente!",
    "E": "No peito de quem joga. No coração de quem torce. Esse é o nosso escudo!",
}
ASSETS = Path(__file__).resolve().parent / "voice-assets"


def synthesize(kind, text, target):
    import google.auth
    from google.auth.transport.requests import AuthorizedSession

    cred, project = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
    project = project or cred.quota_project_id
    if not project:
        raise RuntimeError("project")
    voice, style = PROFILE[kind]
    style = "Português do Brasil nativo. Locução publicitária esportiva em 6 segundos, sem música. " + style
    url = f"https://aiplatform.googleapis.com/v1/projects/{project}/locations/global/publishers/google/models/{MODEL}:generateContent"
    payload = {
        "contents": [{"role": "user", "parts": [{"text": text, "speechMetadata": {"style": style}}]}],
        "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": {"voiceConfig": {"voice": voice}}},
    }
    with AuthorizedSession(cred, max_refresh_attempts=0, refresh_timeout=6) as session:
        response = session.post(url, json=payload, timeout=(4, 12), allow_redirects=False)
        response.raise_for_status()
        body = response.json()
    candidate = body["candidates"][0]
    if candidate.get("finishReason", "STOP") != "STOP":
        raise RuntimeError("incomplete")
    data = b"".join(base64.b64decode(p["inlineData"]["data"], validate=True)
                    for p in candidate["content"]["parts"] if "inlineData" in p)
    if data[:4] != b"RIFF" or len(data) > 700000:
        raise ValueError("audio")
    target.write_bytes(data)
    usage = body.get("usageMetadata", {})
    return {"input": usage.get("promptTokenCount"), "output": usage.get("candidatesTokenCount")}


def mix(wav, bed, dest):
    with wave.open(str(wav), "rb") as sound:
        duration = sound.getnframes() / sound.getframerate()
        if not 1.3 <= duration <= 11.0 or sound.getparams()[:3] != (1, 2, 24000):
            raise ValueError("duration")
        y = array("h", sound.readframes(sound.getnframes()))
    energy = [sum(u*u for u in y[j:j+960])/960 for j in range(0,len(y),960)]
    power = sorted(energy)[int(len(energy)*.75)]**.5
    if power < 80:
        raise ValueError("silent")
    gain = min(14, -16.2-20*log10(power/32768))
    speed = max(1, duration/8.55)
    before = min(1.32, (10-duration/speed)*.42)
    after = before+duration/speed
    delay = round(before*1000)
    env = (f"if(lt(t,{before-.31}),0.78,if(lt(t,{before}),0.78-(0.78-0.28)*(t-{before-.31})/.31,"
           f"if(lt(t,{after}),0.28,min(.91,0.28+(t-{after})*1.22))))")
    graph = (f"[0:a]aresample=44100,asetpts=PTS-STARTPTS,volume='{env}':eval=frame[bed];"
             f"[1:a]afade=t=in:d=0.09,afade=t=out:st={duration-.07}:d=0.065,atempo={speed},highpass=f=82,"
             f"volume={gain}dB,acompressor=threshold=.18:ratio=3:attack=8:release=105:makeup=1.28,"
             "equalizer=f=2900:t=q:w=0.88:g=1.6,aresample=44100,aecho=0.95:1.0:62|109:0.08|0.04,"
             f"pan=stereo|c0=c0|c1=c0,adelay={delay}:all=1[voice];"
             "[bed][voice]amix=inputs=2:duration=first:normalize=0,alimiter=limit=.87:attack=4:release=95:"
             "level=false:latency=true,atrim=end_sample=441000[a]")
    subprocess.run(["ffmpeg","-nostdin","-loglevel","error","-y","-i",str(bed),"-i",str(wav),
                    "-filter_complex",graph,"-map","[a]","-c:a","aac","-ar","44100","-b:a","160k",str(dest)],
                   check=True, timeout=5)


def prepare(folder):
    request = json.loads((folder/"voice.json").read_text(encoding="utf8"))
    kind, text = request["kind"], request["text"]
    if kind not in PROFILE or not isinstance(text,str) or len(text) > 140:
        raise ValueError("script")
    template = request.get("withClub")
    named = False
    if isinstance(template,str) and template.count("{clube}")==1 and kind in ("J","M","E"):
        try:
            from crest_name import read_club
            badge = "escudo-original.png" if kind=="J" else "escudo1.png"
            club = read_club(folder/badge)
            line = template.replace("{clube}", club)
            if club and len(line)<=121:
                text, named = line, True
        except Exception:
            pass  # The player-only script still works if recognition is unavailable.
    if not text:
        return {"source":"recorded","club":False}
    dest = folder/"voice.m4a"
    # One mix per clip ticket and script, even if upload is retried. No names in paths or logs.
    cache = Path(os.environ.get("LOCALAPPDATA",str(Path.home()))) / "OMascote" / "voice-cache"
    cache.mkdir(parents=True,exist_ok=True)
    key = hashlib.sha256(json.dumps([MODEL,kind,PROFILE[kind],request["key"],text]).encode()).hexdigest()
    cached = cache/(key+".m4a")
    for entry in cache.glob("*.m4a"):
        try:
            if time.time()-entry.stat().st_mtime>86400:
                entry.unlink()
        except OSError:
            pass
    if cached.is_file() and cached.stat().st_size>8000:
        shutil.copyfile(cached,dest)
        return {"source":"cache","club":named}
    wav = folder/"speech.wav"
    usage = synthesize(kind, text, wav)
    mix(wav, ASSETS/(kind+".wav"), dest)
    try:
        temp = cached.with_suffix(".tmp")
        shutil.copyfile(dest,temp)
        temp.replace(cached)
    except OSError:
        pass
    return {"source":"google","club":named,**usage}


if __name__ == "__main__":
    try:
        print(json.dumps(prepare(Path(sys.argv[1]))))
    except Exception as exc:
        # Response content and credentials never go into the worker log.
        print(json.dumps({"source":"fallback","reason":type(exc).__name__}))
