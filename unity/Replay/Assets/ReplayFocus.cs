using UnityEngine;
using UnityEngine.Rendering;

public partial class Replay
{
    Lens focusLens;
    Material defocus;

    // ADV uses the far side of the focus curve only. Distances are in metres,
    // lens length and the 0.03 mm circle of confusion are in millimetres.
    static bool FocusCurve(Lens camera,float near,float far,out Vector4 curve) {
        curve=Vector4.zero;
        var f=camera?.dofSetting;
        if(f==null || !f.active || f.focalPoint<=0 || f.fNumber<=0 ||
            f.maxBlurSpread<=0 || camera.focalLength<=0 || far<=near)return false;
        double d=f.focalPoint;
        double q=1000*d*f.fNumber*.03;
        double square=(double)camera.focalLength*camera.focalLength;
        if(square<=q)return false;
        float back=(float)(d*q/(square-q)),front=(float)(d*q/(square+q));
        float point=f.focalPoint/far;
        curve=new Vector4(1/(point*Mathf.Max(.05f,(front+back)*.5f)),
            front/(far-near),back/(far-near),point);
        return true;
    }

    static Vector2 BlurStep(float spread,int width,int height) {
        float aspect=(float)width/height;
        float y=spread*aspect/(16f/9f)/512;
        return new Vector2(y/aspect,y);
    }

    static RenderTexture FocusBuffer(int width,int height,RenderTextureFormat format) {
        var tex=RenderTexture.GetTemporary(Mathf.Max(1,width),Mathf.Max(1,height),0,format,
            RenderTextureReadWrite.Linear);
        tex.filterMode=FilterMode.Bilinear;
        tex.wrapMode=TextureWrapMode.Clamp;
        return tex;
    }

    // Pack the background CoC into alpha on the two reduced levels. This keeps
    // the original per-tap weights without requiring three WebGL draw buffers.
    RenderTexture BlurLevel(RenderTexture input,int pass,Vector2 step) {
        var output=FocusBuffer(input.width/2,input.height/2,RenderTextureFormat.ARGBHalf);
        var scratch=FocusBuffer(output.width,output.height,RenderTextureFormat.ARGBHalf);
        defocus.SetVector("_SampleStep",new Vector4(1f/output.width,1f/output.height,0,0));
        Graphics.Blit(input,output,defocus,pass);
        defocus.SetVector("_SampleStep",new Vector4(0,step.y,.75f,.5f));
        Graphics.Blit(output,scratch,defocus,3);
        defocus.SetVector("_SampleStep",new Vector4(step.x,0,1.25f,1.5f));
        Graphics.Blit(scratch,output,defocus,3);
        RenderTexture.ReleaseTemporary(scratch);
        return output;
    }

    RenderTexture DepthOfField(RenderTexture source) {
        if(!FocusCurve(focusLens,lens.nearClipPlane,lens.farClipPlane,out var curve) ||
            source.depth==0 || !SystemInfo.SupportsRenderTextureFormat(RenderTextureFormat.ARGBHalf))
            return null;
        if(!defocus)defocus=new Material(Resources.Load<Shader>("Defocus"));
        int w=source.width,h=source.height;
        var step=BlurStep(focusLens.dofSetting.maxBlurSpread,w,h);
        defocus.SetVector("_FocusCurve",curve);
        defocus.SetTexture("_SceneDepth",source,RenderTextureSubElement.Depth);
        var mask=FocusBuffer(w,h,SystemInfo.SupportsRenderTextureFormat(RenderTextureFormat.RHalf)
            ? RenderTextureFormat.RHalf : RenderTextureFormat.ARGBHalf);
        Graphics.Blit(source,mask,defocus,0);
        defocus.SetTexture("_FocusMask",mask);
        var medium=BlurLevel(source,1,step);
        var low=BlurLevel(medium,2,step);
        var mix=Buffer(medium.width,medium.height);
        defocus.SetTexture("_Low",low);
        Graphics.Blit(medium,mix,defocus,4);
        RenderTexture.ReleaseTemporary(medium);
        RenderTexture.ReleaseTemporary(low);
        var result=Buffer(w,h);
        defocus.SetTexture("_Blur",mix);
        Graphics.Blit(source,result,defocus,5);
        RenderTexture.ReleaseTemporary(mix);
        RenderTexture.ReleaseTemporary(mask);
        return result;
    }
}
