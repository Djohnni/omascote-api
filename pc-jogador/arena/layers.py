"""Isolate a supplied badge locally, preserving existing transparency."""
import json, os, sys
from pathlib import Path
os.environ.update(OMP_NUM_THREADS='3', OPENBLAS_NUM_THREADS='1')
import cv2
import numpy as np
from PIL import Image, ImageOps, ImageDraw
import onnxruntime as ort
cv2.setNumThreads(2)
model = None

def predict(im):
    global model
    if model is None:
        opt = ort.SessionOptions()
        opt.intra_op_num_threads = 3
        opt.inter_op_num_threads = 1
        opt.add_session_config_entry('session.intra_op.allow_spinning','0')
        model = ort.InferenceSession(str(Path.home()/'.u2net/isnet-general-use.onnx'),opt,providers=['CPUExecutionProvider'])
    arg = model.get_inputs()[0]
    w,h = arg.shape[3],arg.shape[2]
    rgb = im.convert('RGB').resize((w,h),Image.Resampling.LANCZOS)
    x = np.asarray(rgb,dtype=np.float32)/255-.5
    tensor = np.ascontiguousarray(x.transpose(2,0,1)[None])
    m = model.run([model.get_outputs()[0].name],{arg.name:tensor})[0][0,0]
    return cv2.resize(np.uint8(np.clip((m-.08)*302,0,255)),im.size)

def contours(a):
    return cv2.findContours(np.uint8(a>100),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]

def trim(im,scene):
    alpha = np.asarray(im.getchannel('A'))
    inferred=scene or (alpha<64).mean()<.018
    if inferred:
        alpha=predict(im)
        # Thin dark outlines can appear open in the soft matte. Seal them before filling.
        r=max(3,min(im.size)//45)|1
        kernel=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(r,r))
        alpha=cv2.morphologyEx(alpha,cv2.MORPH_CLOSE,kernel)
    paths=contours(alpha)
    if not paths:return None
    main=max(paths,key=cv2.contourArea)
    x,y,w,h=cv2.boundingRect(main)
    if min(w,h)<12 or w*h<im.width*im.height*.039 or (scene and (h>im.height*.92 or w<im.width*.24)):return None
    if w>im.width*.97 and h>im.height*.97 and cv2.contourArea(main)>.94*w*h:return None
    if inferred:
        mask=np.zeros_like(alpha)
        # Fill internal holes to preserve text and white stripes.
        cv2.drawContours(mask,[p for p in paths if cv2.contourArea(p)>w*h*.001],-1,255,cv2.FILLED)
        hull=cv2.convexHull(main)
        if cv2.contourArea(main)<.86*cv2.contourArea(hull):
            cv2.drawContours(mask,[hull],-1,255,cv2.FILLED)
        alpha=cv2.GaussianBlur(mask,(3,3),.67)
    im.putalpha(Image.fromarray(alpha))
    return im.crop(im.getbbox())

def medal(im):
    # If there is no separable foreground, frame the full reference without cropping.
    badge=Image.new('RGBA',(800,800))
    pen=ImageDraw.Draw(badge)
    pen.ellipse((3,3,796,796),'#0f182a','#f1bf52',13)
    pen.ellipse((23,23,776,776),None,'#af8342',4)
    src=ImageOps.contain(im,(531,531),Image.Resampling.LANCZOS)
    badge.alpha_composite(src,((800-src.width)//2,(800-src.height)//2))
    return badge

def render(folder,kind):
    shapes=[]
    locations=[]
    if kind!='E':
        from locate import locate, grayscale
        art=grayscale(Image.open(folder/'arte.png').resize((720,1280),Image.Resampling.LANCZOS))
    for index in range(2 if kind.startswith('P') else 1):
        ref=Image.open(folder/f'escudo{index+1}.png').convert('RGBA')
        badge=None
        if kind=='E':
            badge=trim(Image.open(folder/'arte.png').convert('RGBA'),True)
        if badge is None:
            badge=trim(ref.copy(),False)
        if badge is None:badge=medal(ref)
        badge.thumbnail((960,1050),Image.Resampling.LANCZOS)
        if kind!='E':
            locations.append(locate(art,badge,kind,index))
        polys=contours(np.asarray(badge.getchannel('A')))
        if not polys:raise ValueError('empty')
        pts=cv2.convexHull(np.vstack(polys)) if len(polys)>1 else polys[0]
        approx=cv2.approxPolyDP(pts, max(1,cv2.arcLength(pts,True)*.0015),True)
        if len(approx)<3:approx=cv2.convexHull(pts)
        shapes.append([[float(x)/badge.width,float(y)/badge.height] for x,y in approx[:,0,:]])
        badge.save(folder/f'layer{index}.png')
    if locations:
        (folder/'placements.json').write_text(json.dumps(locations),encoding='utf8')
    (folder/'shape.json').write_text(json.dumps(shapes),encoding='utf8')

if __name__=='__main__':
    render(Path(sys.argv[1]),sys.argv[2])
