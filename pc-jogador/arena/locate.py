"""Find large crests already drawn into an arena poster. Coordinates are in 720 x 1280."""
import cv2
import numpy as np

def grayscale(rgb):
    return cv2.cvtColor(np.array(rgb.convert("RGB")),cv2.COLOR_RGB2GRAY)

def section(kind, index):
    if kind=="M": return 0,434,720,1280
    return (0 if index==0 else 345),0,(375 if index==0 else 720),1135

def edge_map(gray):
    g=cv2.GaussianBlur(gray,(3,3),.8)
    return cv2.GaussianBlur(cv2.Canny(g,55,145).astype('float32'),(7,7),1.7)

def locate(art,badge,kind,index):
    # Ignore texture from the removed background.
    x,y,r,b=section(kind,index)
    area=art[y:b,x:r]
    ratio=badge.width/badge.height
    alpha=np.array(badge.getchannel("A"))
    rgb=grayscale(badge)
    gray=np.where(alpha>88,rgb,64).astype('uint8')
    sift=cv2.SIFT_create(nfeatures=2200,contrastThreshold=.024)
    p,desc=sift.detectAndCompute(gray,alpha)
    q,target=sift.detectAndCompute(area,None)
    rough=None
    if desc is not None and target is not None and len(target)>2:
        pairs=[i for i,j in cv2.BFMatcher().knnMatch(desc,target,k=2) if i.distance<.79*j.distance]
        if len(pairs)>=5:
            u=np.float32([p[i.queryIdx].pt for i in pairs])
            v=np.float32([q[i.trainIdx].pt for i in pairs])
            mat,used=cv2.estimateAffinePartial2D(u,v,method=cv2.RANSAC,ransacReprojThreshold=8)
            if mat is not None and used.sum()>=5 and mat[0,0]>.05 and abs(mat[1,0])<.34*mat[0,0]:
                center=mat@np.array([badge.width/2,badge.height/2,1])
                rough=[*center,mat[0,0]*badge.width,mat[0,0]*badge.height]
    # Robust to relief, color shifts and perspective changes in the generated badge.
    if rough is not None and not (100<rough[2]<(630 if kind=='M' else 405) and 83<rough[3]<745):
        rough=None
    scale=.5
    def match(zoom,aspect):
        w=int(zoom*scale);h=int(zoom*scale/ratio*aspect)
        if w<21 or h<23 or w>scene.shape[1] or h>scene.shape[0]:return
        if rough is not None and not .68*rough[2]<=zoom<=1.25*rough[2]:return
        lum=cv2.resize(gray,(w,h),interpolation=cv2.INTER_AREA)
        tmpl=edge_map(lum)
        if tmpl.std()<4:return
        score=cv2.matchTemplate(scene,tmpl,cv2.TM_CCOEFF_NORMED)
        score=score*.54+cv2.matchTemplate(light,lum,cv2.TM_CCOEFF_NORMED)*.46
        if rough is not None:
            cx,cy=rough[0]*scale-w/2,rough[1]*scale-h/2
            yy,xx=np.ogrid[:score.shape[0],:score.shape[1]]
            score-=.05*((xx-cx)**2+(yy-cy)**2)/(w*.27)**2
        _,v,_,(i,j)=cv2.minMaxLoc(score)
        return v,i/scale+x,j/scale+y,w/scale,h/scale
    light=cv2.resize(area,None,fx=scale,fy=scale,interpolation=cv2.INTER_AREA)
    scene=edge_map(light)
    low,high=(230,555) if kind=='M' else (122,349)
    best=max((a for a in (match(w,asp) for w in range(low,high,18) for asp in (.88,1.,1.12)) if a),default=None)
    if best is None:return None
    for w in range(int(best[3])-12,int(best[3])+13,4):
        for asp in [.85,.9,.95,1.,1.05,1.11,1.17]:
            hit=match(w,asp)
            if hit and hit[0]>best[0]:best=hit
    score,left,top,w,h=best
    confirmed=rough is not None and abs(rough[0]+x-left-w*.5)<w*.26 and abs(rough[1]+y-top-h*.5)<h*.26
    if not confirmed and (min(w,h)<135 or max(w,h)<175):return None
    if score<(.145 if confirmed else .40) or h>730:return None
    return [left,top,w,h,round(score,3)]
