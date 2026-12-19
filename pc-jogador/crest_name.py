"""Read a short team name from the original badge, offline, never from a shirt."""
import re
from pathlib import Path

GENERIC = {
    "FUTEBOL", "FUTEBOLCLUBE", "FUTEBOLCLUB", "FUTSAL", "FUTEBOLDESALAO",
    "ESPORTECLUBE", "FUTEBOLDECAMPO", "CLUBE", "SPORTCLUB", "SOCCER",
    "FOOTBALLCLUB", "FOOTBALL", "ASSOCIACAO", "ASSOCIAÇÃO", "ESPORTE", "DESDE",
    "FUNDADO", "FUNDADA", "BRASIL", "CAMPEAO", "CAMPEÃO", "SOCIETY", "AMADOR",
}


def spaced(image, box, text):
    # Some recognition models omit spaces. Use column gaps only when the
    # connected runs agree with the actual number of recognized letters.
    if " " in text or len(text) < 5:
        return text
    import cv2
    import numpy as np
    quad = np.asarray(box, dtype=np.float32)
    w, h = round(float(np.linalg.norm(quad[0]-quad[1]))), round(float(np.linalg.norm(quad[0]-quad[3])))
    if w < 30 or h < 7:
        return text
    dest = np.float32([[0,0],[w,0],[w,h],[0,h]])
    line = cv2.warpPerspective(image, cv2.getPerspectiveTransform(quad,dest), (w,h))
    gray = cv2.cvtColor(line,cv2.COLOR_BGR2GRAY)
    _, ink = cv2.threshold(gray,0,255,cv2.THRESH_OTSU)
    for mask in (ink,255-ink):
        dark = ((mask>0).sum(axis=0) >= max(1,h*.12)).astype(np.int8)
        delta = np.diff(np.r_[0,dark,0])
        starts, ends = np.where(delta==1)[0], np.where(delta==-1)[0]
        if len(starts)!=len(text):
            continue
        gaps = starts[1:]-ends[:-1]
        limit = max(2.1*float(np.median(gaps)), .24*h)
        return "".join((" " if i and gaps[i-1]>limit else "")+c for i,c in enumerate(text))
    return text


def candidate(label):
    if re.search(r"www|@|\.(?:com|net|org|br)\b|://",label,re.I):
        return None
    name = re.sub(r"\s+", " ", label.upper().replace(".","").strip())
    name = re.sub(r"(?:19|20)\d{2}$", "", name).strip()
    if not re.fullmatch(r"[A-ZÀ-ÖØ-Þ]+(?:[ '-][A-ZÀ-ÖØ-Þ]+){0,5}", name):
        return None
    compact = name.replace(" ", "")
    if compact in GENERIC or not 4 <= len(compact) <= 34:
        return None
    parts = re.fullmatch(r"(.{4,}?)\s*(FC|EC|SC|FUTEBOL\s*CLUBE|ESPORTE\s*CLUBE)", name)
    core = (parts[1] if parts else name).strip()
    if core.replace(" ","") in GENERIC or not re.search("[AEIOUÁÉÍÓÚÃÕÊÔ]", core):
        return None
    # A short article can be joined to the name by the OCR decoder.
    if " " not in core:
        core = re.sub(r"^(LOS|LAS|SÃO|SAO|SANTA|REAL)(?=[A-ZÀ-Þ]{4,}$)",r"\1 ",core)
    return core.title(), bool(parts)


def read_club(file):
    if not Path(file).is_file():
        return ""
    import cv2
    import numpy as np
    from rapidocr_onnxruntime import RapidOCR
    cv2.setNumThreads(1)
    image = cv2.imdecode(np.frombuffer(Path(file).read_bytes(),dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    if image is None:
        return ""
    if image.ndim < 3:
        image = cv2.cvtColor(image,cv2.COLOR_GRAY2BGR)
    elif image.shape[2] == 4:
        alpha = image[:,:,3:4].astype(np.float32)/255
        image = (image[:,:,:3]*alpha+255*(1-alpha)).astype(np.uint8)
    ocr = RapidOCR(intra_op_num_threads=2,inter_op_num_threads=1)
    rows,_ = ocr(image,use_cls=False)
    options = []
    for box,label,confidence in rows or []:
        if float(confidence)<.80:
            continue
        found = candidate(spaced(image,box,label.strip()))
        if not found:
            continue
        name, explicit = found
        area = abs(cv2.contourArea(np.float32(box)))
        options.append((area*float(confidence)*(2 if explicit else 1),name))
    options.sort(reverse=True)
    if not options or (len(options)>1 and options[1][0]>.80*options[0][0]):
        return ""
    return options[0][1]
