using UnityEngine;

public partial class Replay
{
    readonly Vector4[] flareSlots=new Vector4[4],flareColors=new Vector4[4],flareEnds=new Vector4[4];
    readonly float[] flareKinds=new float[4];
    const int MaxBloomLevels=7;
    readonly RenderTexture[] levels=new RenderTexture[MaxBloomLevels];
    string modelAA;
    Vector2Int modelDisplay;

    void PresentModel(RenderTexture resolved,RenderTexture destination) {
        var size=modelDisplay;
        // If the pane is small, the browser could otherwise skip entire
        // strands between pixels. Average the four quadrants of each
        // display pixel first, then replicate it into the drawing buffer.
        if(size.x>0 && size.y>0 && resolved.width>size.x*1.5f && resolved.height>size.y*1.5f){
            var display=Buffer(size.x,size.y);
            try {
                composite.SetFloat("_ModelRadius",.25f*resolved.width/size.x);
                Graphics.Blit(resolved,display,composite,6);
                display.filterMode=FilterMode.Point;
                Graphics.Blit(display,destination);
            } finally {
                RenderTexture.ReleaseTemporary(display);
            }
            return;
        }
        // Preserve native pixels, interpolate only at non-native scales.
        if(resolved.width==size.x && resolved.height==size.y)resolved.filterMode=FilterMode.Point;
        Graphics.Blit(resolved,destination);
    }

    void FinalPass(RenderTexture source,RenderTexture destination) {
        // Model, HomeTalk and MV pass an optional quality override. Default to FXAA.
        bool supersample=modelAA=="ssaa" || modelAA=="ssaa-fxaa";
        int pass=modelAA=="off" || modelAA=="ssaa"?5:4;
        if(!supersample){
            Graphics.Blit(source,destination,composite,pass);
            return;
        }
        // In SSAA modes the WebGL drawing buffer is twice the requested
        // output size on both axes. Bilinear sampling at the centres of
        // 2x2 blocks resolves all four shaded samples in linear colour.
        var resolved=Buffer(Mathf.Max(1,source.width/2),Mathf.Max(1,source.height/2));
        var filter=source.filterMode;
        try {
            source.filterMode=FilterMode.Bilinear;
            Graphics.Blit(source,resolved,composite,pass);
            PresentModel(resolved,destination);
        } finally {
            source.filterMode=filter;
            RenderTexture.ReleaseTemporary(resolved);
        }
    }

    // VLBloom computes spread from the fractional mip before limiting the
    // number of allocated levels. Each upsample vertex applies half the spread.
    static int BloomLevels(int width,int height,float diffusion,out float radius) {
        int span=Mathf.Max(1,Mathf.Max(width,height)/2);
        float depth=Mathf.Log(span,2)+Mathf.Min(10,diffusion)-10;
        int whole=Mathf.FloorToInt(depth);
        radius=.5f*(.5f+depth-whole);
        return Mathf.Clamp(whole,2,MaxBloomLevels);
    }

    // Keep emissive windows and lamps above white until the final composite.
    // Opaque ADV targets have no alpha channel. Use the original 11/11/10
    // layout for capture and post-processing where color rendering allows it.
    static RenderTextureFormat? sceneFormat;
    static RenderTextureFormat SceneColor => sceneFormat ??= SelectSceneFormat();
    static RenderTextureFormat SelectSceneFormat() {
        if(SystemInfo.SupportsRenderTextureFormat(RenderTextureFormat.RGB111110Float))
            return RenderTextureFormat.RGB111110Float;
        return SystemInfo.SupportsRenderTextureFormat(RenderTextureFormat.ARGBHalf)
            ? RenderTextureFormat.ARGBHalf : RenderTextureFormat.ARGB32;
    }

    static RenderTexture Buffer(int width,int height) {
        var tex=RenderTexture.GetTemporary(width,height,0,SceneColor,RenderTextureReadWrite.Linear);
        tex.filterMode=FilterMode.Bilinear;
        tex.wrapMode=TextureWrapMode.Clamp;
        return tex;
    }

    RenderTexture lastStoryImage;
    bool storyWaiting, isStory;
    void OnRenderImage(RenderTexture source,RenderTexture destination) {
        // Keep the previous completed frame during a seek. A new room can
        // take several render ticks to stream in, especially over WebGL.
        if(isStory && storyWaiting && lastStoryImage) {
            Graphics.Blit(lastStoryImage,destination);
            return;
        }
        if(isStory && !storyWaiting && (!lastStoryImage || lastStoryImage.width!=source.width ||
            lastStoryImage.height!=source.height)) {
            if(lastStoryImage){lastStoryImage.Release();Destroy(lastStoryImage);}
            lastStoryImage=new RenderTexture(source.width,source.height,0,SceneColor,RenderTextureReadWrite.Linear);
        }
        var output=isStory && lastStoryImage ? lastStoryImage : destination;
        if(isStory && flareFrame!=null)StoryFlares(source);
        var focused=DepthOfField(source);
        RenderTexture scene=storyFrame==null?null:Buffer(source.width,source.height);
        try {
            Composite(focused?focused:source,scene?scene:output);
            if(scene)StoryLayers(scene,output);
            if(output!=destination)Graphics.Blit(output,destination);
        } finally {
            if(focused)RenderTexture.ReleaseTemporary(focused);
            if(scene)RenderTexture.ReleaseTemporary(scene);
        }
    }

    static Vector4 HighlightGain(float[] wheel) {
        if(wheel?.Length!=4)return Vector4.one;
        float lift=wheel[3]*((wheel[3]<0)?1:4);
        return new Vector4(Mathf.Max(0,Mathf.GammaToLinearSpace(wheel[0])+lift),
                           Mathf.Max(0,Mathf.GammaToLinearSpace(wheel[1])+lift),
                           Mathf.Max(0,Mathf.GammaToLinearSpace(wheel[2])+lift),0);
    }

    void ConcertGrade(Lighting data) {
        var neutral=new Vector4(.5f,.5f,.5f,1);
        var low=Read4(data.splitShadows,neutral);
        var high=Read4(data.splitHighlights,neutral);
        bool split=low!=neutral || high!=neutral;
        low.w=data.splitBalance*.01f;
        composite.SetVector("_SplitShadows",low);
        composite.SetVector("_SplitHighlights",high);
        composite.SetVector("_Highlights",HighlightGain(data.highlights));
        composite.SetVector("_Grade",new Vector4(data.highlightsStart,
            Mathf.Max(data.highlightsStart+.0001f,data.highlightsEnd),split?1:0,0));
    }

    // D65 to the authored white point in the CAT02 cone response space.
    static Vector4 WhitePoint(float temperature, float tint) {
        if(temperature==0 && tint==0)return Vector4.one;
        float x=.31271f-temperature*(temperature<0?.1f:.05f)/65;
        float y=x*(2.87f-3*x)-.27509507f+.05f*tint/65;
        float X=x/y,Z=(1-x-y)/y;
        return new Vector4(.949237f/(.7328f*X+.4296f-.1624f*Z),
            1.03542f/(-.7036f*X+1.6975f+.0061f*Z),
            1.08728f/(.003f*X+.0136f+.9834f*Z),0);
    }

    void Composite(RenderTexture source,RenderTexture destination) {
        var data=currentLighting;
        if(!composite) {
            Graphics.Blit(source,destination);
            return;
        }
        if(data==null||(data.toneMode==0 && data.bloomIntensity<=0 && data.saturation==0 &&
            data.contrast==0 && data.postExposure==0 && data.colorFilter?.Length!=4 &&
            data.temperature==0 && data.tint==0 && data.hueShift==0 && data.aberration==0 &&
            data.vignetteIntensity==0 && !(data.paraffin?.Length>0))) {
            FinalPass(source,destination);
            return;
        }
        int countFlares=Mathf.Min(data.paraffin?.Length??0,flareSlots.Length);
        for(int i=0;i<countFlares;i++) {
            var flare=data.paraffin[i];
            // Square uses a corner radius and full extents. Only the two
            // ellipse passes take a UV offset and inverse radii.
            flareSlots[i]=flare.type==4
                ? new Vector4(Mathf.Max(0,flare.center[0]),0,Mathf.Max(.1f,flare.size[0]),Mathf.Max(.1f,flare.size[1]))
                : new Vector4(flare.center[0],flare.center[1],
                    1/Mathf.Max(.0001f,flare.size[0]),1/Mathf.Max(.0001f,flare.size[1]));
            flareColors[i]=((Color)Read4(flare.color0,Vector4.zero)).linear;
            flareEnds[i]=((Color)Read4(flare.color1,Vector4.zero)).linear;
            flareKinds[i]=flare.type;
        }
        composite.SetFloat("_FlareCount",countFlares);
        composite.SetVectorArray("_FlareSettings",flareSlots);
        composite.SetVectorArray("_Color0",flareColors);
        composite.SetVectorArray("_Color1",flareEnds);
        composite.SetFloatArray("_FlareType",flareKinds);
        composite.SetVector("_Balance",WhitePoint(data.temperature,data.tint));
        float hue=data.hueShift*Mathf.Deg2Rad;
        composite.SetVector("_Adjust",new Vector4(Mathf.Cos(hue),Mathf.Sin(hue),data.aberration*.05f,modelAA=="off"?1:0));
        composite.SetVector("_Filter",((Color)Read4(data.colorFilter,Vector4.one)).linear);
        composite.SetFloat("_Saturation",data.saturation*.01f);
        if(data.toneMode!=0)ConcertGrade(data);
        composite.SetVector("_Tone",new Vector4(data.toneMode,Mathf.Pow(2,data.postExposure),data.contrast*.01f,0));
        if(data.vignetteIntensity>0) {
            bool center=data.vignetteCenter?.Length==2;
            composite.SetVector("_Vignette",new Vector4(center?data.vignetteCenter[0]:.5f,center?data.vignetteCenter[1]:.5f,
                data.vignetteIntensity*3,Mathf.Max(.01f,data.vignetteSmoothness*5)));
            composite.SetVector("_EdgeTint",((Color)Read4(data.vignetteColor,Vector4.zero)).linear);
        } else composite.SetVector("_Vignette",new Vector4(.5f,.5f,0,1));
        if(data.bloomIntensity<=0) {
            composite.SetFloat("_Strength",0);
            Combine(source,destination,Texture2D.blackTexture);
            return;
        }
        composite.SetFloat("_Threshold",Mathf.GammaToLinearSpace(data.bloomThreshold));
        composite.SetFloat("_Strength",Mathf.Pow(2,data.bloomIntensity*.1f)-1);
        int count=BloomLevels(source.width,source.height,data.bloomDiffusion,out float radius);
        composite.SetFloat("_Radius",radius);
        var current=source;
        for(int i=0;i<count;++i){
            levels[i]=Buffer(Mathf.Max(1,current.width/2),Mathf.Max(1,current.height/2));
            Graphics.Blit(current,levels[i],composite,i==0?0:1);
            current=levels[i];
        }
        for(int i=count-2;i>=0;--i){
            var next=Buffer(levels[i].width,levels[i].height);
            composite.SetTexture("_BloomTex",levels[i]);
            Graphics.Blit(current,next,composite,2);
            RenderTexture.ReleaseTemporary(levels[i]);
            RenderTexture.ReleaseTemporary(current);
            current=next;
        }
        Combine(source,destination,current);
        RenderTexture.ReleaseTemporary(current);
    }

    void Combine(RenderTexture source,RenderTexture destination,Texture bloom) {
        composite.SetTexture("_BloomTex",bloom);
        // No spatial filter needs the graded image in this mode. Apply the
        // fade in the same pass and avoid a full-size store and reload.
        if(modelAA=="off") {
            Graphics.Blit(source,destination,composite,3);
            return;
        }
        var scene=Buffer(source.width,source.height);
        Graphics.Blit(source,scene,composite,3);
        FinalPass(scene,destination);
        RenderTexture.ReleaseTemporary(scene);
    }
}
