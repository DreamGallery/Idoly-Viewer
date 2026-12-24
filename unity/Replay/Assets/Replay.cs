using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.Animations;
using UnityEngine.Scripting;
using UnityEngine.Rendering;

public partial class Replay : MonoBehaviour
{
    [Serializable] class TransformData { public Vector3 position, rotation, scale; }
    [Serializable] class Focus { public bool active; public float focalPoint, fNumber, maxBlurSpread; }
    [Serializable] class Lens { public float focalLength, nearClipPlane, farClipPlane; public float[] quaternion; public TransformData transform; public Focus dofSetting; }
    [Serializable] class Grip { public float[] current, prior; public float mix; }
    [Serializable] class Actor {
        public string id, body, face, hair, prop;
        public bool hideProp, restartSwing;
        public Grip grip, gripRight;
        public string[] extras, hidden;
        public bool standalone;
        public BoneTrack bones;
        public float[] speech;
        public Target look;
        public TransformData transform;
        public float[] human, move, values, tint, ik;
        public MotionKey[] history;
        public string[] hashes;
        public float opacity, rouge, sweat, elapsed;
    }
    [Serializable] class MotionKey {
        public bool hasPlacement;
        public TransformData placement;
        public float[] human, speech, move, ik;
        public Target look;
        public Vector3 cameraPosition;
    }
    [Serializable] class BoneSample {
        public string key;
        public bool placed;
        public TransformData transform;
        public float[] human, move;
    }
    [Serializable] class GazePoint {
        public int type, bones;
        public float azimuth, elevation;
        public BoneSample subject;
    }
    [Serializable] class Target : GazePoint {
        public float weight, eyesWeight, headWeight, bodyWeight, mix;
        public TransformData placement;
        public Vector3 camera;
        public bool hasCamera, hasPrevious, hasPlacement;
        public GazePoint previous;
    }
    [Serializable] class Layout { public Vector2 position, scale; public float angle; }
    [Serializable] class Frame {
        public bool story, direct;
        public string[] resident;
        public Picture[] pictures;
        public float cutMix;
        public double cut, saveCut;
        public Effect[] effects;
        public Wind wind;
        public BoneTrack backgroundBones;
        public ProFlare[] proFlares;
        public Concert concert; public int displayWidth, displayHeight; public Layout layout; public string environment; public bool studio, studioGrid; public string modelAA; public double clock, stamp; public float fade; public string fadeColor; public Lighting lighting; public Lens capture; public Lens camera; public Actor[] actors; }
    [Serializable] class Part { public Node[] nodes; public Geometry[] meshes; public Swing[] swings; public SwingSpan[] spans; public Driver[] drivers;
        public UpperClothData upperCloth;
        public UpperClothData[] extraCloth;
        public BodyCollider[] colliders;
        public Furisode[] furisode;
        public AnimationCurve[] angleCurve;
        public string angleTarget, shadowRoot;
        public float[] shadowBox;
        public EyeHighlight[] eyeHighlights;
        public string SkyMap, SkyMode;
        public EnvironmentReflection[] reflections;
        public float[] SkyTint, Ambient, SunDir, SunColor, FillDir, FillColor;
        public float SkyExposure, SkyRotation; }
    [Serializable] class Node { public string name, parent; public float[] position, rotation, scale; }
    [Serializable] class Geometry {
        public string name;
        public bool prop;
        public float[] pivot;
        public float[] pos, normals, tangents, uv, uv2, uv3, weights, bind, probe, sunVisibility;
        public string colors;
        public int[] joints;
        public string[] bones;
        public Group[] groups;
        public Shape[] shapes;
    }
    [Serializable] class Group {
        public string stageRole, LEDMap;
        public float LEDScale;
        public string name, program, BaseMap, BumpMap, ShadeMap, DefMap, LayerMap, EmissionMap, Lightmap;
        public float Metallic, Smoothness;
        public float[] BaseColor, MultiplyColor, MultiplyOutlineColor, EmissionColor, SpecularThreshold, LayerWeight;
        public float Cutoff, Cull, HighLightLevel, SpecularAdd, EnableLayerMap, EnableEmission;
        public int[] triangles;
        public int queue, reflection;
        public bool vertexColor, alphaClip, transparent, outdoor;
    }
    [Serializable] class Flare {
        public int type;
        public float[] center, size, color0, color1;
    }
    [Serializable] class DensityFog {
        public float density, maxAmount, sphereRadius, sphereMaxAmount;
        public float[] color, spherePosition, sphereColor;
    }
    [Serializable] class Lighting {
        public DensityFog fog;
        public Flare[] paraffin;
        public float[] colorFilter;
        public float temperature, tint, hueShift, aberration;
        public float bloomIntensity, bloomThreshold, bloomDiffusion, saturation;
        public float[] lightColor, mainLightAngle, rimAngle, rimColor, shadeColorMultiply, reflectionColor, eyeReflectionColor;
        public float giScale, additiveLightScale, postExposure, contrast, fNumber, maxBlurSpread;
        public int toneMode;
        public float[] highlights, splitShadows, splitHighlights, shadowAngle;
        public float highlightsStart, highlightsEnd, splitBalance, shadowStrength, shadowOffset;
        public int shadowMode;
        public float[] vignetteCenter, vignetteColor;
        public float vignetteIntensity, vignetteSmoothness;
        public float mainLightSpace, matCapOffset, matCapSmoothScale, shadeApplyRatio, rimPower, rimAdditive;
    }
    [Serializable] class EyeHighlight { public string hash; public float value; }

    // Half weight selects the first sweat decal. Above that, crossfade to the second.
    static Vector4 SweatLayers(float weight) {
        float t=2*weight-1;
        return new Vector4(1-Mathf.Abs(t),Mathf.Max(t,0),0,0);
    }

    // Match the player's Color properties. Unity converts RGB once on upload.
    // Coverage is handled separately by the dither passes.
    static void ApplyTint(Cast cast,float[] rgb) {
        var color=rgb?.Length==3 ? new Color(rgb[0],rgb[1],rgb[2]) : Color.white;
        if(cast.tint.Equals(color))return;
        cast.tint=color;
        foreach(var mat in cast.materials)mat.SetColor("_MultiplyColor",color);
        foreach(var edge in cast.outlines)edge.material.SetColor("_MultiplyOutlineColor",color);
    }

    static float HighlightOffset(EyeHighlight[] bindings,Actor actor) {
        if(bindings==null || actor.hashes==null)return 0;
        float offset=0;
        foreach(var binding in bindings) {
            int i=Array.IndexOf(actor.hashes,binding.hash);
            if(i>=0)offset+=binding.value*Mathf.Clamp01(actor.values[i]);
        }
        return offset;
    }

    // Authored face corrections are applied after expression, gaze and speech.
    // The side channels fade out as the view approaches vertical.
    static Vector4 FaceAngles(Quaternion head,Quaternion camera,AnimationCurve[] curves) {
        var relative=Quaternion.Inverse(head)*(camera*Quaternion.AngleAxis(180,Vector3.up));
        var angles=relative.eulerAngles;
        float tilt=-Mathf.DeltaAngle(0,angles.x);
        float side=Mathf.Abs(Mathf.DeltaAngle(0,angles.y))*(1-Mathf.Clamp01((Mathf.Abs(tilt)-45)/45));
        return new Vector4(Mathf.Clamp01(curves[0].Evaluate(tilt)),Mathf.Clamp01(curves[1].Evaluate(tilt)),
                           Mathf.Clamp01(curves[2].Evaluate(side)),Mathf.Clamp01(curves[3].Evaluate(side)));
    }

    static readonly string[] FaceSuffixes={"_top045","_under045","_side045","_side090"};
    [Serializable] class Shape { public string hash,name; public float[] delta; }
    class BlendBinding {
        public SkinnedMeshRenderer skin;
        public string hash;
        public int index;
        public float previous=float.NaN;
    }
    readonly Dictionary<string,float> frameWeights = new Dictionary<string,float>(StringComparer.Ordinal);
    int viewNumber;

    class Cast {
        public Transform root;
        public int queuedParts, visibleIn;
        public readonly List<BlendBinding> bindings = new List<BlendBinding>();
        public readonly List<(Transform root,Bounds box)> shadowBoxes=new List<(Transform,Bounds)>();
        public readonly HashSet<Transform> shadowBones=new HashSet<Transform>();
        public float eyeHeight;
        public Node[] nodes;
        public Cast probe;
        public readonly Dictionary<string,Transform> bones = new Dictionary<string,Transform>();
        public readonly List<SkinnedMeshRenderer> skins = new List<SkinnedMeshRenderer>();
        public readonly List<Material> materials = new List<Material>();
        public readonly List<(SkinnedMeshRenderer skin,int submesh,Material material)> outlines =
            new List<(SkinnedMeshRenderer,int,Material)>();
        public readonly List<(SkinnedMeshRenderer skin,int submesh,Material material,int pass)> casters =
            new List<(SkinnedMeshRenderer,int,Material,int)>();
        public HumanPoseHandler handler;
        public HumanPose pose;
        public bool ready, failed;
        public int lastUsed;
        public Avatar avatar;
        public Animator animator;
        public SecondaryRig rig;
        public EyeHighlight[] eyeHighlights;
        public Material highlightMaterial;
        public Color tint=Color.white;
        public readonly List<Material> sweatMaterials=new List<Material>();
        public Transform angleTarget;
        public AnimationCurve[] angleCurves;
        public readonly List<(SkinnedMeshRenderer skin,int index,int axis)> corrections =
            new List<(SkinnedMeshRenderer,int,int)>();
        public readonly Dictionary<SkinnedMeshRenderer,string> assets = new Dictionary<SkinnedMeshRenderer,string>();
        public readonly Dictionary<Transform,Quaternion> rest = new Dictionary<Transform,Quaternion>();
    }

    readonly Dictionary<string,Cast> pool = new Dictionary<string,Cast>();
    readonly List<(Cast cast,float opacity)> actorsInShot = new List<(Cast,float)>();
    readonly Dictionary<string,Texture2D> maps = new Dictionary<string,Texture2D>();
    readonly HashSet<string> pending = new HashSet<string>();
    Material scenery;
    Mesh screenQuad;
    Texture2D bitmap;
    int backdropId;
    bool loadingBackdrop;
    Camera lens;
    Shader shader, hairShader, outlineShader, environmentShader;
    CommandBuffer outlines;
    Cubemap actorCube, eyeCube, liveEyeCube;
    bool loadEye, loadLiveEye;
    Material composite;
    Lighting currentLighting;
    int reflectionsPending;
    string baseUrl;
    bool published;
    bool missing, lastMissing, firstFrame=true, lastWaiting, reflectionMissing;
    readonly HashSet<Material> failedMaterials=new HashSet<Material>();
    readonly HashSet<string> incompleteScenes=new HashSet<string>();
    int queuedMipLoads;

    UnityWebRequestAsyncOperation SendAsset(UnityWebRequest request,bool resolve=true) {
#if UNITY_WEBGL && !UNITY_EDITOR
        // The host pins this snapshot and resolves binary resources to
        // immutable URLs. Script and assembly loading stays on the site.
        if (published && resolve) {
            string resolved = ReplayResource(request.url);
            if (!String.IsNullOrEmpty(resolved)) request.url = resolved;
        }
#endif
        var operation=request.SendWebRequest();
#if UNITY_WEBGL && !UNITY_EDITOR
        downloads.Add(operation);
        operation.completed+=DownloadComplete;
#endif
        return operation;
    }
#if UNITY_WEBGL && !UNITY_EDITOR
    [System.Runtime.InteropServices.DllImport("__Internal")]
    static extern void ReplayUseHostFullscreen();
    [System.Runtime.InteropServices.DllImport("__Internal")]
    static extern string ReplayResource(string url);
    [System.Runtime.InteropServices.DllImport("__Internal")]
    static extern void ReplayAssets(float loaded, int total);
    [System.Runtime.InteropServices.DllImport("__Internal")]
    static extern void ReplayStatus(int waiting, int missing);
    [System.Runtime.InteropServices.DllImport("__Internal")]
    static extern void ReplayModelHit();
    [System.Runtime.InteropServices.DllImport("__Internal")]
    static extern void ReplayPresented(double stamp, int width, int height);
    int presentedWidth, presentedHeight;
    double pendingStamp=-1, presentedStamp=-1;
    int unchangedFrames;

    // The browser drives every animated pose, including dialogue idle motion.
    // Wake in SendMessage itself: skipped renders don't run WaitForEndOfFrame.
    void WakeRenderer() {
        if(unchangedFrames>=3)OnDemandRendering.renderFrameInterval=1;
        unchangedFrames=0;
    }

    // Count distinct requests only. A large batch discovers its texture
    // dependencies while meshes arrive, including uploads still in the queue.
    readonly HashSet<UnityWebRequestAsyncOperation> downloads=new HashSet<UnityWebRequestAsyncOperation>();
    int completedDownloads, reportedTotal;
    float reportedDownloads;
    void DownloadComplete(AsyncOperation operation) {
        if(downloads.Remove((UnityWebRequestAsyncOperation)operation))++completedDownloads;
    }
    void ReportAssets(bool waiting, bool visible) {
        if(downloads.Count==0 && completedDownloads==0 && reportedTotal==0)return;
        if(visible && (waiting || reportedTotal>0)) {
            int total=completedDownloads+downloads.Count+queuedMipLoads;
            foreach(var actor in pool.Values)if(!actor.failed)total+=actor.queuedParts;
            float loaded=completedDownloads;
            foreach(var task in downloads)
                loaded+=task.isDone?1:Mathf.Clamp01(task.webRequest.downloadProgress);
            if(total>0 && (total!=reportedTotal || loaded!=reportedDownloads)) {
                reportedTotal=total;
                reportedDownloads=loaded;
                ReplayAssets(loaded,total);
            }
        }
        // A seek can supersede a partially loaded scene. Late completions
        // from that scene must not count towards the next loading interval.
        if(!waiting || !visible) {
            downloads.Clear();
            completedDownloads=reportedTotal=0;
            reportedDownloads=0;
        }
    }

    IEnumerator Start() {
        var endOfFrame=new WaitForEndOfFrame();
        while(true){
            yield return endOfFrame;
            if(episode && !episodeReady)ReportAssets(true,true);
            if(pendingStamp<0)presentedStamp=-1;
            else if(pendingStamp!=presentedStamp || presentedWidth!=Screen.width || presentedHeight!=Screen.height){
                presentedStamp=pendingStamp;
                presentedWidth=Screen.width;
                presentedHeight=Screen.height;
                ReplayPresented(presentedStamp,presentedWidth,presentedHeight);
            }
            if(pendingStamp>=0 && unchangedFrames<3 && ++unchangedFrames==3)
                OnDemandRendering.renderFrameInterval=60;
        }
    }
#endif

    void Awake()
    {
        lens = GetComponent<Camera>();
        lens.allowHDR=SceneColor!=RenderTextureFormat.ARGB32;
        lens.cullingMask=1;
        var bg = new GameObject("Scenery");
        bg.transform.SetParent(transform,false);
        bg.transform.localPosition = Vector3.forward;
        var quad = new Mesh {
            vertices = new[]{new Vector3(-.5f,-.5f),new Vector3(.5f,-.5f),new Vector3(-.5f,.5f),new Vector3(.5f,.5f)},
            triangles = new[]{0,2,1,2,3,1}
        };
        quad.bounds=new Bounds(Vector3.zero, Vector3.one*10000);
        bg.AddComponent<MeshFilter>().sharedMesh = screenQuad = quad;
        scenery = new Material(Resources.Load<Shader>("Scenery"));
        sceneryRenderer=bg.AddComponent<MeshRenderer>();
        sceneryRenderer.sharedMaterial = scenery;
        scenery.mainTexture=Texture2D.grayTexture;
        composite = new Material(Resources.Load<Shader>("Composite"));
        shader = Resources.Load<Shader>("Actor");
        hairShader = Resources.Load<Shader>("Hair");
        outlineShader = Resources.Load<Shader>("ActorOutline");
        // VLForward finishes the actor and hair cover passes for the entire
        // cast before testing the expanded silhouettes against that depth.
        outlines = new CommandBuffer { name = "Actor outlines" };
        lens.AddCommandBuffer(CameraEvent.AfterForwardOpaque,outlines);
        environmentShader = Resources.Load<Shader>("Environment");
        baseUrl = new Uri(new Uri(Application.absoluteURL), "/replay-local/models/").ToString();
        // All ADV quality levels keep the four exported influences. Set this
        // before creating the runtime meshes, including on WebGL's High preset.
        QualitySettings.skinWeights=SkinWeights.FourBones;
        // Match the game's VeryHigh preset before any actor, room or LIVE
        // textures load. Unity respects per-texture opt-outs (anisoLevel 0).
        QualitySettings.anisotropicFiltering=AnisotropicFiltering.ForceEnable;
        // The mobile ADV player applies FXAA after compositing.
        QualitySettings.antiAliasing=0;
        lens.allowMSAA=false;
        Application.targetFrameRate = 60;
#if UNITY_WEBGL && !UNITY_EDITOR
        WebGLInput.captureAllKeyboardInput = false;
        ReplayUseHostFullscreen();
#endif
    }

    static Vector3 Vec(float[] array,int i=0) => new Vector3(array[i],array[i+1],array[i+2]);
    static Quaternion Rot(float[] a,int i=0) => new Quaternion(a[i],a[i+1],a[i+2],a[i+3]);

    // Choose the eye map on the first frame, once we know which stage is playing.
    // An older local export may only have the general probe.
    [Preserve] public void AssetRoot(string path) {
        // Only same-origin snapshot paths supplied by the host may replace the local root.
        if(path.StartsWith("/catalog/releases/",StringComparison.Ordinal) && path.EndsWith("/replay/",StringComparison.Ordinal)
            && path.All(c=>char.IsLetterOrDigit(c)||c=='/'||c=='_'||c=='-')) {
            baseUrl=new Uri(new Uri(Application.absoluteURL),path+"models/").ToString();
            published=true;
        }
    }

    void RequestEye(bool live) {
        if(!loadLiveEye && !loadEye && SystemInfo.SupportsTextureFormat(TextureFormat.RGB9e5Float))
            StartCoroutine(ReflectionMap("actor"));
        if(live ? loadLiveEye : loadEye)return;
        if(live)loadLiveEye=true;
        else loadEye=true;
        if(SystemInfo.SupportsTextureFormat(TextureFormat.RGB9e5Float))
            StartCoroutine(ReflectionMap(live?"eye-live":"eye"));
    }

    IEnumerator ReflectionMap(string name)
    {
        ++reflectionsPending;
        try {
            using(var req=UnityWebRequest.Get(baseUrl+name+".bin")){
                yield return SendAsset(req);
                var data=req.downloadHandler.data;
                if(req.result!=UnityWebRequest.Result.Success || data?.Length!=131064) {
                    if(name=="eye-live")RequestEye(false);
                    else reflectionMissing=true;
                    yield break;
                }
                // Original prefiltered levels in +X,-X,+Y,-Y,+Z,-Z order.
                var cube=new Cubemap(64,TextureFormat.RGB9e5Float,true){
                    filterMode=FilterMode.Trilinear,wrapMode=TextureWrapMode.Clamp
                };
                int offset=0;
                for(int face=0;face<6;face++)for(int mip=0;mip<7;mip++){
                    int size=64>>mip;
                    cube.SetPixelData<byte>(data,mip,(CubemapFace)face,offset);
                    offset+=size*size*4;
                }
                cube.Apply(false,true);
                if(name=="eye")eyeCube=cube;
                else if(name=="eye-live")liveEyeCube=cube;
                else {
                    actorCube=cube;
                    Shader.SetGlobalTexture("_ActorCube",cube);
                }
            }
        } finally { --reflectionsPending; }
    }

    int activeMipLoads;
    IEnumerator Texture(string key,Material target,string slot,string stagePath=null)
    {
        if (string.IsNullOrEmpty(key)) yield break;
        // Two venues may use the same map name for different baked textures.
        if(stagePath!=null)key=stagePath+key;
        bool setMap=stagePath!=null || key.StartsWith("t_env_",StringComparison.Ordinal)
            || key.StartsWith("t_lm_env_",StringComparison.Ordinal) || key.StartsWith("t_sky_",StringComparison.Ordinal);
        if(setMap)setMaps.Add(key);
        if (!maps.ContainsKey(key) && pending.Add(key)) {
            bool ktx=key.EndsWith(".ktx",StringComparison.Ordinal);
            try {
                var url=(stagePath==null?baseUrl:"")+key+(ktx?"":".png");
                if(ktx)yield return LoadMipmaps(key,url,setMap);
                else {
                    bool raw=slot=="_LayerMap"||slot=="_BumpMap"||(slot=="_DefMap"&&target.shader!=environmentShader);
                    using(var req=raw?UnityWebRequest.Get(url):UnityWebRequestTexture.GetTexture(url,true)) {
                        yield return SendAsset(req);
                        if(setMap && discardSet)yield break;
                        if(req.result==UnityWebRequest.Result.Success) {
                            if(raw) {
                                var data=new Texture2D(2,2,TextureFormat.RGBA32,true,true);
                                if(data.LoadImage(req.downloadHandler.data,true))maps[key]=data;
                                else Destroy(data);
                            } else maps[key]=DownloadHandlerTexture.GetContent(req);
                        }
                    }
                }
            } finally {
                pending.Remove(key);
                if(!(setMap && discardSet) && !maps.ContainsKey(key)) Debug.LogError("Texture unavailable " + key);
            }
        }
        while (pending.Contains(key)) yield return null;
        if(target && !maps.ContainsKey(key))failedMaterials.Add(target);
        if (target && maps.TryGetValue(key,out var map)) {
            target.SetTexture(slot,map);
            map.wrapMode=stagePath!=null||key.StartsWith("t_env_") ? TextureWrapMode.Repeat : TextureWrapMode.Clamp;
        }
    }

    static Vector4 Read4(float[] values,Vector4 fallback) => values?.Length==4 ?
        new Vector4(values[0],values[1],values[2],values[3]) : fallback;

    // VLSRPCameraPass packs azimuth and elevation in different orders
    // for camera-relative and world-space lights. Only the former follows roll.
    static Vector4 MainLight(float[] angles,bool world,float roll) {
        float x=angles?.Length==2?angles[0]:-15;
        float y=angles?.Length==2?angles[1]:15;
        var rotation=world?Quaternion.Euler(-x,y+180,0):
            Quaternion.AngleAxis(-roll,Vector3.forward)*Quaternion.Euler(-y,x,0);
        Vector4 result=rotation*Vector3.forward;
        result.w=world?1:0;
        return result;
    }

    static Vector3 RimLight(float[] angles) =>
        (angles?.Length==2?Quaternion.Euler(angles[1],angles[0],0):Quaternion.Euler(2.5f,2.5f,0))*Vector3.forward;

    // Game3DManager uses this unweighted curve to scale the outline by
    // the actor camera FOV independently of the background capture lens.
    static AnimationCurve outlineScale;
    static float OutlineRatio(float fov) {
        outlineScale??=new AnimationCurve(
            new Keyframe(0.0f, 7.751327515f, 0.779006243f, 0.779006243f),
            new Keyframe(20.089092255f, 26.485862732f, 1.239011645f, 1.239011645f),
            new Keyframe(30.512731552f, 42.523109436f, 1.406917334f, 1.406917334f),
            new Keyframe(39.80160141f, 53.872772217f, 0.954800785f, 0.954800785f),
            new Keyframe(49.842102051f, 59.664100647f, 0.252085835f, 0.252085835f),
            new Keyframe(60.241897583f, 60.660682678f, 0.077601463f, 0.077601463f),
            new Keyframe(80.136161804f, 60.790496826f, 0.023101004f, 0.0f)
        );
        return fov/outlineScale.Evaluate(fov);
    }

    void ApplyLighting(Lighting data,bool live)
    {
        currentLighting=data;
        ApplyFog(data?.fog);
        bool configured=data?.mainLightAngle?.Length==2;
        var key=MainLight(data?.mainLightAngle,data?.mainLightSpace==1,transform.eulerAngles.z);
        Shader.SetGlobalVector("_MatCapMainLight",key);
        Shader.SetGlobalVector("_MatCapLightColor",Read4(data?.lightColor,Vector4.one));
        Shader.SetGlobalVector("_MatCapParam",configured ?
            new Vector4(data.matCapOffset,data.matCapSmoothScale,1-data.shadeApplyRatio,data.rimPower) :
            new Vector4(.25f,1,0,32));
        Shader.SetGlobalVector("_MatCapRimLight",RimLight(data?.rimAngle));
        var rim=Read4(data?.rimColor,Vector4.one*.34f);
        rim.w=configured?data.rimAdditive:1;
        Shader.SetGlobalVector("_MatCapRimColor",rim);
        Shader.SetGlobalVector("_ShadeMultiplyColor",Read4(data?.shadeColorMultiply,Vector4.one));
        Shader.SetGlobalVector("_OutlineParam",new Vector4(.05f,1,.05f,OutlineRatio(lens.fieldOfView)));
        var eye=live&&liveEyeCube?liveEyeCube:eyeCube;
        if(eye)Shader.SetGlobalTexture("_EyeCube",eye);
        Shader.SetGlobalVector("_EyeReflection",eye?Read4(data?.eyeReflectionColor,Vector4.one):Vector4.zero);
        Shader.SetGlobalVector("_ActorShadowParams",data?.shadowAngle?.Length==2 ?
            new Vector4(data.shadowStrength,data.shadowOffset,0,0) : Vector4.one);
        Shader.SetGlobalVector("_ActorReflection",actorCube?Read4(data?.reflectionColor,Vector4.one):Vector4.zero);
    }

    Material ActorMaterial(Group g)
    {
        bool hair=g.program=="Hair" || g.name=="m_hir";
        bool iris=g.program=="Eye" || g.name=="m_eye";
        bool glow=g.program=="EyeHighLight" || g.name=="m_ehl";
        bool decal=g.program=="FacialParts" || g.name=="m_flp";
        bool rouge=g.program=="FacialParts AlphaControl" || g.name=="m_rge";
        bool brow=g.program=="FaceParts" || g.name=="m_fcp";
        bool eyeBase=g.program=="EyeBase" || g.name=="m_ebs";
        bool cutout=g.program=="Cutout" || g.alphaClip || g.name.EndsWith("co");
        var mat=new Material(hair?hairShader:shader);
        int order=hair?5:decal||rouge?4:glow?3:iris?2:brow||eyeBase?1:0;
        mat.renderQueue=g.queue>0?g.queue:2000+order;
        mat.SetFloat("_Layer",hair?3:iris?1:glow?2:rouge?4:decal?5:brow?6:g.program=="Cutout"?7:0);
        mat.SetFloat("_Cull",cutout||decal||rouge?0:string.IsNullOrEmpty(g.program)?2:g.Cull);
        // Actor cutouts use a fixed shader threshold even on materials that
        // serialize the default 0.5 value. Other alpha clips keep their own.
        mat.SetFloat("_Cutoff",g.program=="Cutout"?.33f:cutout?g.Cutoff:0);
        mat.SetFloat("_Reflection",hair||brow||glow||decal||rouge?0:1);
        mat.SetVector("_BaseColor",Read4(g.BaseColor,Vector4.one));
        mat.SetVector("_MultiplyColor",Read4(g.MultiplyColor,Vector4.one));
        mat.SetVector("_LayerWeight",g.EnableLayerMap>0?Read4(g.LayerWeight,Vector4.zero):Vector4.zero);
        mat.SetVector("_EmissionColor",g.EnableEmission>0?Read4(g.EmissionColor,Vector4.zero):Vector4.zero);
        mat.SetVector("_SpecularThreshold",Read4(g.SpecularThreshold,new Vector4(.4f,.05f,0,0)));
        mat.SetFloat("_SpecularAdd",g.SpecularAdd);
        mat.SetFloat("_HighLightLevel",glow&&g.HighLightLevel==0?1:g.HighLightLevel);
        if(eyeBase||brow||hair){
            mat.SetFloat("_StencilRef",brow?128:hair?32:64);
            mat.SetFloat("_StencilPass",2);
            if(hair)mat.SetFloat("_StencilComp",7);
        } else if(iris||glow||decal||rouge){
            mat.SetFloat("_ZWrite",0);
            mat.SetFloat("_Dst",glow?1:10);
            if(iris||glow){
                // Eye and EyeHighLight preserve the alpha written by EyeBase.
                mat.SetInt("_ColorMask",(int)(ColorWriteMask.Red|ColorWriteMask.Green|ColorWriteMask.Blue));
                mat.SetFloat("_StencilRef",64);
                mat.SetFloat("_StencilComp",3);
            }
        }
        if(glow)StartCoroutine(Texture("eye-sphere",mat,"_ReflectionSphereMap"));
        StartCoroutine(Texture(g.BaseMap,mat,"_BaseMap"));
        StartCoroutine(Texture(g.ShadeMap,mat,"_ShadeMap"));
        StartCoroutine(Texture(g.DefMap,mat,"_DefMap"));
        StartCoroutine(Texture(g.LayerMap,mat,"_LayerMap"));
        StartCoroutine(Texture(g.EmissionMap,mat,"_EmissionMap"));
        return mat;
    }

    void Attach(Cast cast, Geometry g)
    {
        var mesh = new Mesh {name = g.name};
        var vertices = new Vector3[g.pos.Length/3];
        var normals = new Vector3[vertices.Length];
        var uv = new Vector2[vertices.Length];
        var weights = new BoneWeight[vertices.Length];
        for (int i=0;i<vertices.Length;++i) {
            vertices[i] = Vec(g.pos,i*3);
            if(g.normals.Length>0) normals[i] = Vec(g.normals,i*3);
            uv[i] = new Vector2(g.uv[2*i],g.uv[2*i+1]);
            int j = i*4;
            weights[i] = new BoneWeight {
                boneIndex0=g.joints[j],boneIndex1=g.joints[j+1],boneIndex2=g.joints[j+2],boneIndex3=g.joints[j+3],
                weight0=g.weights[j],weight1=g.weights[j+1],weight2=g.weights[j+2],weight3=g.weights[j+3]
            };
        }
        mesh.vertices = vertices;
        mesh.uv = uv;
        if(g.uv2?.Length==vertices.Length*2) {
            var uv2=new Vector2[vertices.Length];
            for(int i=0;i<uv2.Length;i++)uv2[i]=new Vector2(g.uv2[2*i],g.uv2[2*i+1]);
            mesh.uv2=uv2;
        }
        if(!string.IsNullOrEmpty(g.colors)) {
            var colors=Convert.FromBase64String(g.colors);
            var rgba=new Color32[vertices.Length];
            for(int i=0;i<rgba.Length;i++){
                int j=i*4;
                rgba[i]=new Color32(colors[j],colors[j+1],colors[j+2],colors[j+3]);
            }
            mesh.colors32=rgba;
        }
        mesh.normals = normals;
        mesh.boneWeights = weights;
        var bind = new Matrix4x4[g.bones.Length];
        for(int i=0;i<g.bind.Length;i++) bind[i/16][(i%16)/4,i%4]=g.bind[i];
        mesh.bindposes = bind;
        mesh.subMeshCount = g.groups.Length;
        var mats = new Material[g.groups.Length];
        for (int i=0;i<mats.Length;i++) {
            var group = g.groups[i];
            mesh.SetTriangles(group.triangles,i);
            mats[i]=ActorMaterial(group);
            if(group.program=="EyeHighLight"||group.name=="m_ehl")cast.highlightMaterial=mats[i];
            if(group.name=="m_fce" && group.EnableLayerMap>0 && !string.IsNullOrEmpty(group.LayerMap))
                cast.sweatMaterials.Add(mats[i]);
            cast.materials.Add(mats[i]);
        }
        foreach(var shape in g.shapes) {
            var d = new Vector3[vertices.Length];
            for(int i=0;i<shape.delta.Length;i+=4) d[(int)shape.delta[i]]=Vec(shape.delta,i+1);
            mesh.AddBlendShapeFrame(shape.hash,100,d,null,null);
        }
        var obj = new GameObject(g.name);
        obj.transform.SetParent(cast.root,false);
        var skin = obj.AddComponent<SkinnedMeshRenderer>();
        skin.enabled=false;
        skin.quality=SkinQuality.Bone4;
        skin.sharedMesh=mesh;
        // Cache the names once. Mesh.GetBlendShapeName allocates a managed
        // string on every call, including for channels absent from this pose.
        for(int i=0;i<g.shapes.Length;i++)
            cast.bindings.Add(new BlendBinding{skin=skin,hash=g.shapes[i].hash,index=i});
        if(cast.angleTarget) {
            for(int i=0;i<g.shapes.Length;i++) {
                var name=g.shapes[i].name;
                if(string.IsNullOrEmpty(name))continue;
                int axis=Array.FindIndex(FaceSuffixes,s=>name.EndsWith(s,StringComparison.Ordinal));
                if(axis>=0)cast.corrections.Add((skin,i,axis));
            }
        }
        skin.bones=g.bones.Select(n=>cast.bones[n]).ToArray();
        skin.sharedMaterials=mats;
        for(int i=0;i<g.groups.Length;i++) {
            var group=g.groups[i];
            bool surface=group.program=="Default" || group.program=="Cutout" || group.program=="Hair";
            mats[i].SetFloat("_ReceiveActorShadow",surface||group.program=="FaceParts"?1:0);
            if(!g.prop && (surface || group.program=="EyeBase")) {
                int pass=mats[i].FindPass("ACTORDEPTH");
                if(pass>=0)cast.casters.Add((skin,i,mats[i],pass));
            }
            if(!group.vertexColor || (group.program!="Default" && group.program!="Hair" &&
                                     group.program!="FaceParts"))continue;
            var outline=new Material(outlineShader);
            outline.SetVector("_MultiplyOutlineColor",Read4(group.MultiplyOutlineColor,Vector4.one));
            cast.outlines.Add((skin,i,outline));
        }
        skin.updateWhenOffscreen=true;
        cast.skins.Add(skin);

    }

    static void CreateAvatar(Cast cast)
    {
        var names = new Dictionary<string,string> {{"Hips","Hips"},{"Spine","Spine"},{"Chest","Spine1"},
            {"UpperChest","Spine2"},{"Neck","Neck"},{"Head","Head"}};
        foreach(string side in new[]{"Left","Right"}) {
            foreach(string name in new[]{"Shoulder","Hand","Foot","Eye"})names[side+name]=side+name;
            names[side+"UpperLeg"]=side+"UpLeg";names[side+"LowerLeg"]=side+"Leg";
            names[side+"UpperArm"]=side+"Arm";names[side+"LowerArm"]=side+"ForeArm";
            names[side+"Toes"]=side+"ToeBase";
            foreach(string finger in new[]{"Thumb","Index","Middle","Ring","Little"}) {
                int i=1;
                foreach(string joint in new[]{"Proximal","Intermediate","Distal"})
                    names[side+" "+finger+" "+joint]=side+"Hand"+(finger=="Little"?"Pinky":finger)+(i++);
            }
        }
        var desc = new HumanDescription {
            human=names.Where(p=>cast.bones.ContainsKey(p.Value)).Select(p=>new HumanBone {
                humanName=p.Key,boneName=p.Value,limit=new HumanLimit {useDefaultValues=true}
            }).ToArray(),
            skeleton=cast.root.GetComponentsInChildren<Transform>(true).Select(tr=>new SkeletonBone {
                name=tr.name,position=tr.localPosition,rotation=tr.localRotation,scale=tr.localScale
            }).ToArray(),
            // SolisActorController overrides the base rig's twist distribution
            // when building each runtime avatar, including the finger chains.
            upperArmTwist=1,lowerArmTwist=0,upperLegTwist=1,lowerLegTwist=0,
            armStretch=.05f,legStretch=.05f,
            hasTranslationDoF=false
        };
        var avatar = cast.avatar = AvatarBuilder.BuildHumanAvatar(cast.root.gameObject,desc);
        if (!avatar.isValid || !avatar.isHuman) { Debug.LogError("Avatar invalid");return; }
        cast.handler = new HumanPoseHandler(avatar,cast.root);
        cast.handler.GetHumanPose(ref cast.pose);
    }

    static void SetupRig(Cast cast, List<Part> parts,bool standalone=false)
    {
        cast.eyeHighlights=parts.Select(p=>p.eyeHighlights).FirstOrDefault(a=>a?.Length>0);
        var nodes=parts.SelectMany(p=>p.nodes).Where(n=>!n.name.StartsWith("Geo_")).ToArray();
        foreach(var n in nodes)cast.bones[n.name]=new GameObject(n.name).transform;
        foreach(var n in nodes) {
            var tr=cast.bones[n.name];
            string parent=n.name=="Head_Face"||n.name=="Head_Hair"?"Head":n.parent;
            tr.SetParent(cast.bones.TryGetValue(parent,out var bone)?bone:cast.root,false);
            tr.localPosition=Vec(n.position);
            tr.localRotation=Rot(n.rotation);
            tr.localScale=Vec(n.scale);
        }
        cast.nodes=nodes;
        if(!standalone)CreateAvatar(cast);
        else foreach(var part in parts)foreach(var g in part.meshes)foreach(var name in g.bones)
            if(!cast.bones.ContainsKey(name))cast.bones[name]=cast.root;
        if(cast.bones.TryGetValue("Head",out var head))cast.eyeHeight=head.position.y+.05f;
        foreach(var bone in cast.bones.Values)cast.rest[bone]=bone.localRotation;
        var face=parts.FirstOrDefault(p=>p.angleCurve?.Length==4 && !string.IsNullOrEmpty(p.angleTarget));
        if(face!=null && cast.bones.TryGetValue(face.angleTarget,out cast.angleTarget))
            cast.angleCurves=face.angleCurve;
    }

    IEnumerator Load(Cast cast,Actor actor)
    {
        var parts = new List<Part>();
        var names=PartsOf(actor).ToArray();
        cast.queuedParts=names.Length;
        foreach(string key in names) {
            --cast.queuedParts;
            if(episode && sharedParts.TryGetValue(key,out var cached)) {
                parts.Add(cached);
                if(--partUses[key]==0)sharedParts.Remove(key);
                continue;
            }
            using(var req=UnityWebRequest.Get(baseUrl+key+".json")) {
                yield return SendAsset(req);
                if(req.result!=UnityWebRequest.Result.Success){cast.failed=missing=true;Debug.LogError("Part unavailable "+key);yield break;}
                var part=JsonUtility.FromJson<Part>(req.downloadHandler.text);
                if(episode && --partUses[key]>0)sharedParts[key]=part;
                parts.Add(part);
            }
        }
        SetupRig(cast,parts,actor.standalone);
        // Load order follows the actor definition. Empty part IDs are skipped.
        int index=0;
        if(!actor.standalone && !string.IsNullOrEmpty(actor.body))BindShadowPart(cast,parts[index++],true);
        if(!string.IsNullOrEmpty(actor.face))BindShadowPart(cast,parts[index++],false);
        if(!string.IsNullOrEmpty(actor.hair))BindShadowPart(cast,parts[index],true);
        if(!actor.standalone)cast.rig=new SecondaryRig(cast,parts);
        for(int p=0;p<parts.Count;p++)foreach(var g in parts[p].meshes) {
            Attach(cast,g);
            cast.assets[cast.skins.Last()]=names[p];
        }
        while(pending.Count>0) yield return null;
        cast.ready=true;
    }

    readonly Dictionary<string,GameObject> sets = new Dictionary<string,GameObject>();
    readonly Dictionary<string,Vector3> fillLights = new Dictionary<string,Vector3>();
    readonly HashSet<string> failedSets = new HashSet<string>();
    Camera capture;
    RenderTexture sceneView;
    string lastView;

    IEnumerator PrepareSet(string name)
    {
        sets[name]=null;
        var stagePath=ConcertPath(name);
        bool concert=stagePath!=null;
        using(var request=UnityWebRequest.Get((stagePath??baseUrl)+name+".json")) {
            yield return SendAsset(request);
            if(discardSet)yield break;
            if(request.result!=UnityWebRequest.Result.Success){failedSets.Add(name);missing=true;yield break;}
            var data=JsonUtility.FromJson<Part>(request.downloadHandler.text);
            var environmentCubes=LoadEnvironmentCubes(data.reflections);
            if(environmentCubes.Any(cube=>!cube))incompleteScenes.Add(name);
            var set=new GameObject(name);
            setRoot=set;
            set.SetActive(false);
            if(!string.IsNullOrEmpty(data.SkyMode))skyModes[name]=data.SkyMode;
            if(!string.IsNullOrEmpty(data.SkyMap)){
                var sky=new GameObject("Panorama");
                sky.layer=8;
                sky.transform.SetParent(set.transform,false);
                sky.AddComponent<MeshFilter>().sharedMesh=screenQuad;
                var panorama=new Material(Resources.Load<Shader>("Panorama"));
                setAssets.Add(panorama);
                panorama.SetVector("_SkyTint",((Color)Read4(data.SkyTint,Vector4.one)).linear);
                // The panoramic material declares exposure as a [Gamma] scalar.
                panorama.SetFloat("_Exposure",Mathf.GammaToLinearSpace(data.SkyExposure));
                panorama.SetFloat("_Rotation",data.SkyRotation/360f);
                StartCoroutine(Texture(data.SkyMap,panorama,"_Sky",stagePath));
                sky.AddComponent<MeshRenderer>().sharedMaterial=panorama;
            }
            var materials=new Dictionary<string,Material>();
            foreach(var g in data.meshes) {
                var item=new GameObject("Batch");
                if(g.pivot?.Length==3)hinges.Add((set,item.transform,g.name,Vec(g.pivot)));
                item.layer=8;
                item.transform.SetParent(set.transform,false);
                var mesh=new Mesh();
                var vertices=new Vector3[g.pos.Length/3];
                if(vertices.Length>65535)mesh.indexFormat=UnityEngine.Rendering.IndexFormat.UInt32;
                setAssets.Add(mesh);
                var uv=new Vector2[vertices.Length];
                for (int i=0;i<vertices.Length;++i) {
                    vertices[i]=Vec(g.pos,3*i);
                    uv[i]=new Vector2(g.uv[2*i],g.uv[2*i+1]);
                }
                mesh.vertices=vertices;
                mesh.uv=uv;
                bool hasNormals=g.normals?.Length==g.pos.Length;
                if(hasNormals){
                    var normals=new Vector3[vertices.Length];
                    for(int i=0;i<vertices.Length;i++)normals[i]=Vec(g.normals,3*i);
                    mesh.normals=normals;
                }
                bool probes=hasNormals && g.probe?.Length==g.pos.Length;
                if(probes){
                    var indirect=new Color[vertices.Length];
                    for(int i=0;i<vertices.Length;i++)
                        indirect[i]=new Color(g.probe[3*i],g.probe[3*i+1],g.probe[3*i+2],g.sunVisibility?.Length==vertices.Length?g.sunVisibility[i]:1);
                    mesh.colors=indirect;
                }
                bool tangentFrame=hasNormals && g.tangents?.Length==4*vertices.Length;
                if(tangentFrame) {
                    var tangents=new Vector4[vertices.Length];
                    for(int i=0;i<tangents.Length;i++) {
                        int k=4*i;
                        tangents[i]=new Vector4(g.tangents[k],g.tangents[k+1],g.tangents[k+2],g.tangents[k+3]);
                    }
                    mesh.tangents=tangents;
                }
                if(g.uv2?.Length==2*vertices.Length){
                    var atlas=new Vector2[vertices.Length];
                    for(int i=0;i<vertices.Length;i++)atlas[i]=new Vector2(g.uv2[i*2],g.uv2[i*2+1]);
                    mesh.uv2=atlas;
                }
                if(g.uv3?.Length==2*vertices.Length) {
                    var monitor=new Vector2[vertices.Length];
                    for(int i=0;i<vertices.Length;i++)monitor[i]=new Vector2(g.uv3[i*2],g.uv3[i*2+1]);
                    mesh.uv3=monitor;
                }
                mesh.subMeshCount=g.groups.Length;
                var mats=new Material[g.groups.Length];
                for (int i=0;i<mats.Length;i++) {
                    var gpart=g.groups[i];
                    mesh.SetTriangles(gpart.stageRole=="mirrorMask"?Array.Empty<int>():gpart.triangles,i);
                    string key=gpart.name+"/"+gpart.Cull+"/"+gpart.BaseMap+"/"+gpart.Lightmap+"/"+gpart.outdoor+"/"+probes+"/"+hasNormals+"/"+tangentFrame+"/"+gpart.BumpMap+"/"+gpart.reflection;
                    if(!materials.TryGetValue(key,out var mat)){
                        mat=materials[key]=new Material(environmentShader);
                        setAssets.Add(mat);
                        if(concert)ConcertSurface(mat,gpart,stagePath);
                        else mat.SetFloat("_Cull",gpart.Cull);
                        mat.SetFloat("_Cutoff",gpart.alphaClip?gpart.Cutoff:0);
                        mat.SetFloat("_Metallic",gpart.Metallic);
                        mat.SetFloat("_Smoothness",gpart.Smoothness);
                        bool bump=tangentFrame && !string.IsNullOrEmpty(gpart.BumpMap);
                        mat.SetFloat("_UseBump",bump?1:0);
                        if(bump)StartCoroutine(Texture(gpart.BumpMap,mat,"_BumpMap",stagePath));
                        mat.SetVector("_Ambient",gpart.outdoor&&data.Ambient?.Length==3?Vec(data.Ambient):Vector3.one);
                        mat.SetFloat("_UseProbes",probes&&gpart.outdoor?1:0);
                        if(probes&&gpart.outdoor){
                            if(data.SunDir?.Length>=3)mat.SetVector("_SunDir",Vec(data.SunDir));
                            if(data.SunColor?.Length>=3)mat.SetVector("_SunColor",Vec(data.SunColor));
                        }
                        // A realtime directional light also illuminates lightmapped surfaces.
                        if(hasNormals && (probes&&gpart.outdoor || !string.IsNullOrEmpty(gpart.Lightmap))
                           && data.FillDir?.Length>=3 && data.FillColor?.Length>=3){
                            mat.SetVector("_FillDir",Vec(data.FillDir));
                            mat.SetVector("_FillColor",Vec(data.FillColor));
                        }
                        if(hasNormals && gpart.reflection>0)
                            SetEnvironmentCube(mat,gpart.reflection,data.reflections,environmentCubes,concert);
                        if(gpart.transparent){
                            mat.SetFloat("_ZWrite",0);
                            mat.SetFloat("_Dst",10);
                            mat.SetFloat("_Transparent",1);
                            mat.renderQueue=3000;
                        }
                        mat.SetVector("_BaseColor",((Color)Read4(gpart.BaseColor,Vector4.one)).linear);
                        mat.SetVector("_EmissionColor",Read4(gpart.EmissionColor,Vector4.zero));
                        mat.SetFloat("_UseBaked",string.IsNullOrEmpty(gpart.Lightmap)?0:1);
                        StartCoroutine(Texture(gpart.Lightmap,mat,"_Baked",stagePath));
                        StartCoroutine(Texture(gpart.DefMap,mat,"_DefMap",stagePath));
                        StartCoroutine(Texture(gpart.BaseMap,mat,"_BaseMap",stagePath));
                    }
                    mats[i]=mat;
                }
                // Environment batches are immutable after construction.
                mesh.UploadMeshData(true);
                item.AddComponent<MeshFilter>().sharedMesh=mesh;
                item.AddComponent<MeshRenderer>().sharedMaterials=mats;
            }
            set.SetActive(false);
            if(concert)yield return LoadLiveEffects(set,stagePath);
            while(discardSet ? setMaps.Overlaps(pending) : pending.Count>0)yield return null;
            if(discardSet)yield break;
            if(failedMaterials.Count>0 && set.GetComponentsInChildren<Renderer>(true)
                .Any(r=>r.sharedMaterials.Any(failedMaterials.Contains)))incompleteScenes.Add(name);
            if(data.FillColor?.Length>=3)fillLights[name]=Vec(data.FillColor);
            sets[name]=set;
        }
    }

    void SetCamera(Frame f)
    {
        if(directSet && (!f.direct || f.environment!=directSet.name)) {
            directSet.SetActive(false);
            directSet=null;
        }
        sceneryRenderer.enabled=true;
        lens.cullingMask=1;
        lens.clearFlags=CameraClearFlags.SolidColor;
        lens.backgroundColor=Color.clear;
        lens.nearClipPlane=.01f;
        lens.farClipPlane=1000;
        if(string.IsNullOrEmpty(f.environment)){
            // Keep a room across a short cut to a still, but stop the live rig.
            if(requestedSet!=null && concertFolders.ContainsKey(requestedSet))SelectSet(null);
            lastView=null;
            return;
        }
        SelectSet(f.environment);
        if(concertFolders.ContainsKey(f.environment))return;
        if(!sets.TryGetValue(f.environment,out var backdrop) || !backdrop)return;
        var clear=f.environment.EndsWith("-night")?new Color(.02f,.06f,.16f):new Color(.63f,.76f,.95f);
        skyModes.TryGetValue(f.environment,out var sky);
        if(sky=="black")clear=Color.black;
        var flags=sky=="procedural"?CameraClearFlags.Skybox:CameraClearFlags.SolidColor;
        ApplyDoors(backdrop,f.backgroundBones);
        if(f.direct) {
            directSet=backdrop;
            if(!backdrop.activeSelf)backdrop.SetActive(true);
            sceneryRenderer.enabled=false;
            lens.cullingMask=1|(1<<8);
            lens.clearFlags=flags;
            lens.backgroundColor=clear;
            lastView=null;
            return;
        }
        if(f.capture?.transform==null)return;
        if(!capture) {
            capture=new GameObject("Background capture").AddComponent<Camera>();
            capture.enabled=false;

            capture.cullingMask=1<<8;
            capture.allowHDR=lens.allowHDR;
            capture.allowMSAA=false;
        }
        float scale=Mathf.Clamp(1080f/Screen.height,1,2);
        int width=Mathf.RoundToInt(Screen.width*scale), height=Mathf.RoundToInt(Screen.height*scale);
        if(!sceneView || sceneView.width!=width || sceneView.height!=height) {
            ReleaseView();
            lastView=null;
            sceneView=new RenderTexture(width,height,24,SceneColor,RenderTextureReadWrite.Linear);
            capture.targetTexture=sceneView;
        }
        var key=f.environment+JsonUtility.ToJson(f.capture)+(f.backgroundBones?.values?.Length>0?JsonUtility.ToJson(f.backgroundBones):"");
        if(lastView==key)return;
        lastView=key;
        backdrop.SetActive(true);
        capture.transform.position=f.capture.transform.position;
        capture.transform.eulerAngles=f.capture.transform.rotation;
        capture.clearFlags=flags;
        capture.backgroundColor=clear;
        capture.fieldOfView=Camera.FocalLengthToFieldOfView(f.capture.focalLength,24);
        capture.Render();
        backdrop.SetActive(false);
        scenery.mainTexture=sceneView;
    }

    // Use the supplied original-size texture without a WebP/JPEG round trip.
    IEnumerator Backdrop(string name,int id)
    {
        loadingBackdrop=true;
        using(var req=UnityWebRequestTexture.GetTexture(baseUrl+name+".png",true)){
            yield return SendAsset(req);
            if(id!=backdropId)yield break;
            loadingBackdrop=false;
            if(req.result!=UnityWebRequest.Result.Success){backdropFailed=true;yield break;}
            bitmap=DownloadHandlerTexture.GetContent(req);
            bitmap.wrapMode=TextureWrapMode.Clamp;
            scenery.mainTexture=bitmap;
        }
    }

    [Preserve] public void Background(string image)
    {
        backdropId++;
        backdropFailed=false;
        lastView=null;
        loadingBackdrop=false;
        if(bitmap && !episode)Destroy(bitmap);
        bitmap=null;
        if(image.StartsWith("env_adv_2d_")&&image.All(c=>char.IsLetterOrDigit(c)||c=='_'||c=='-')){
            scenery.mainTexture=Texture2D.grayTexture;
            if(episode) {
                if(images.TryGetValue(image,out bitmap) && bitmap)scenery.mainTexture=bitmap;
                else backdropFailed=true;
            } else StartCoroutine(Backdrop(image,backdropId));
            return;
        }
        if(string.IsNullOrEmpty(image)){scenery.mainTexture=Texture2D.grayTexture;return;}
        bitmap=new Texture2D(2,2,TextureFormat.RGB24,false);
        bitmap.LoadImage(Convert.FromBase64String(image),true);
        bitmap.wrapMode=TextureWrapMode.Clamp;
        scenery.mainTexture=bitmap;
    }

    static readonly string[] Sides = {"Left","Right"};
    // The prop binding is an XYZ Euler curve, unlike Transform.localEulerAngles
    // (ZXY). AnimationMixerPlayable blends the evaluated rotations as quaternions.
    static void ApplyGrip(Transform bone, Grip key)
    {
        var position=Vec(key.current);
        var rotation=DriverRotation(Vec(key.current,3),0);
        if(key.prior?.Length==6) {
            position=Vector3.Lerp(Vec(key.prior),position,key.mix);
            rotation=Quaternion.Lerp(DriverRotation(Vec(key.prior,3),0),rotation,key.mix);
        }
        bone.SetLocalPositionAndRotation(position,rotation);
    }

    static MuscleHandle[] muscleCache;

    static MuscleHandle[] MuscleHandles() {
        var handles=new MuscleHandle[MuscleHandle.muscleHandleCount];
        MuscleHandle.GetMuscleHandles(handles);
        return handles;
    }

    static bool SolveGaze(Cast cast,Vector3 point,Target target) {
        // MuscleHandle queries require the main thread after scene loading.
        var muscles=muscleCache??=MuscleHandles();
        if(cast.handler==null||cast.pose.muscles.Length!=muscles.Length)return false;
        if(!cast.animator) {
            cast.animator=cast.root.gameObject.AddComponent<Animator>();
            cast.animator.avatar=cast.avatar;
            cast.animator.cullingMode=AnimatorCullingMode.AlwaysAnimate;
            cast.animator.Rebind();
            cast.handler.SetHumanPose(ref cast.pose);
        }
        // Feed the sampled muscles into Unity's humanoid IK solver instead
        // of accumulating three world-space rotations along one bone chain.
        var stream=new AnimationStream();
        if(!cast.animator.OpenAnimationStream(ref stream))return false;
        try {
            if(!stream.isHumanStream)return false;
            var human=stream.AsHuman();
            human.bodyLocalPosition=cast.pose.bodyPosition*cast.animator.humanScale;
            human.bodyLocalRotation=cast.pose.bodyRotation;
            for(int i=0;i<muscles.Length;i++)human.SetMuscle(muscles[i],cast.pose.muscles[i]);
            human.SetLookAtPosition(point);
            human.SetLookAtBodyWeight(target.bodyWeight*target.weight);
            human.SetLookAtHeadWeight(target.headWeight*target.weight);
            human.SetLookAtEyesWeight(target.eyesWeight*target.weight);
            // The serialized player does not supply a clamp override.
            human.SetLookAtClampWeight(.5f);
            human.SolveIK();
            for(int i=0;i<muscles.Length;i++)cast.pose.muscles[i]=human.GetMuscle(muscles[i]);
        } finally { cast.animator.CloseAnimationStream(ref stream); }
        cast.handler.SetHumanPose(ref cast.pose);
        return true;
    }

    static Quaternion SpeechRotation(float x,float z,float weight) {
        var turn=Quaternion.AngleAxis(x,Vector3.right)*Quaternion.AngleAxis(z,Vector3.forward);
        return Quaternion.Lerp(Quaternion.identity,turn,weight);
    }

    static void Speech(Cast cast,float[] speech) {
        if(speech==null || speech.Length<4)return;
        float weight=speech.Length>4?speech[4]:1;
        if(cast.bones.TryGetValue("Neck",out var neck))
            neck.localRotation*=SpeechRotation(speech[0],speech[1],weight);
        if(cast.bones.TryGetValue("Head",out var skull))
            skull.localRotation*=SpeechRotation(speech[2],speech[3],weight);
    }

    // Resolve both tween endpoints against the sampled placement. The eye
    // reference is captured before animation, so breathing cannot steer it.
    static Vector3 LookPoint(Vector3 origin, Quaternion facing, GazePoint target, Vector3 destination) {
        if(target.type==1||target.type==2)return origin+10*(destination-origin);
        var delta=Quaternion.AngleAxis(target.elevation,Vector3.right)*
                  Quaternion.AngleAxis(target.azimuth,Vector3.up);
        return origin+10*(facing*delta*Vector3.forward);
    }

    static bool TryBonePosition(Cast source, BoneSample sample, int bone, out Vector3 value) {
        value=default;
        if(sample?.human?.Length!=137 || bone<0 || bone>=(int)HumanBodyBones.LastBone)return false;
        // Never pose the visible character to answer another character's
        // query. Keep a skeleton only, shared by that costume's lookups.
        var pose=source.probe;
        if(pose==null) {
            pose=source.probe=new Cast {root=new GameObject("Gaze sample").transform};
            SetupRig(pose,new List<Part>{new Part {nodes=source.nodes}});
            if(pose.handler==null)return false;
            pose.animator=pose.root.gameObject.AddComponent<Animator>();
            pose.animator.avatar=pose.avatar;
            pose.animator.Rebind();
        }
        if(!pose.animator)return false;
        pose.root.position=sample.placed?sample.transform.position:Vector3.zero;
        pose.root.eulerAngles=sample.placed?sample.transform.rotation:Vector3.zero;
        pose.root.localScale=sample.placed?sample.transform.scale:Vector3.one;
        ApplyBody(pose,sample.human,0,false);
        ApplyMove(pose,sample.move);
        var joint=pose.animator.GetBoneTransform((HumanBodyBones)bone);
        if(!joint)return false;
        value=joint.position;
        return true;
    }

    bool ResolveGaze(Cast cast, Target target, Vector3 cameraPosition, out Vector3 point) {
        var origin=(target.hasPlacement?target.placement.position:cast.root.position)+Vector3.up*cast.eyeHeight;
        var facing=target.hasPlacement?Quaternion.Euler(target.placement.rotation):cast.root.rotation;
        bool Resolve(GazePoint part,out Vector3 p) {
            p=default;
            var dest=target.hasCamera?target.camera:cameraPosition;
            if(part.type==2) {
                var sample=part.subject;
                if(string.IsNullOrEmpty(sample?.key)||!pool.TryGetValue(sample.key,out var other)||
                   !other.ready||!TryBonePosition(other,sample,part.bones,out dest))return false;
            }
            p=LookPoint(origin,facing,part,dest);
            return true;
        }
        if(!Resolve(target,out point))return false;
        if(target.hasPrevious) {
            if(!Resolve(target.previous,out var from))return false;
            point=Vector3.Lerp(from,point,target.mix);
        }
        return true;
    }

    void Aim(Cast cast, Target target, Vector3 cameraPosition, float[] move)
    {
        if(target==null||target.weight<=0||!cast.bones.TryGetValue("Head",out var head))return;
        if(!ResolveGaze(cast,target,cameraPosition,out var point))return;
        var bones=cast.bones;
        // Solve against the original root-local pose. GetHumanPose would
        // bake the stage rotation and position into it a second time.
        // Undo ApplyMove's translation on the target instead of moving the rig.
        if(move?.Length==3&&bones.TryGetValue("Move",out var marker)&&
           bones.TryGetValue("Reference",out var reference)&&bones.TryGetValue("Hips",out var hips)) {
            var delta=reference.position-marker.parent.TransformPoint(Vec(move));
            var hip=hips.localPosition;
            point+=new Vector3(delta.x,0,delta.z)+hips.parent.TransformVector(new Vector3(hip.x,0,hip.z));
        }
        if(SolveGaze(cast,point,target))return;
        // If no humanoid stream is available, aim each joint at the
        // remaining direction after rotating its parents.
        void Turn(Transform bone,float strength){
            var remaining=Quaternion.FromToRotation(bone.forward,point-bone.position);
            bone.rotation=Quaternion.Slerp(Quaternion.identity,remaining,strength*target.weight)*bone.rotation;
        }
        if(bones.TryGetValue("Spine2",out var chest))Turn(chest,target.bodyWeight);
        Turn(head,target.headWeight);
        foreach(string side in Sides)
            if(bones.TryGetValue(side+"Eye",out var eye))Turn(eye,target.eyesWeight);
    }

    static void ReleaseProbe(Cast cast) {
        if(cast.probe==null)return;
        cast.probe.handler?.Dispose();
        if(cast.probe.avatar)Destroy(cast.probe.avatar);
        if(cast.probe.root)Destroy(cast.probe.root.gameObject);
        cast.probe=null;
    }

    // Retain a few recent costumes for seeking. A long HomeTalk browsing
    // session should not keep every visited actor and texture on the GPU.
    void TrimPool(int active)
    {
        if(pool.Count<=Mathf.Max(6,active)||pending.Count>0)return;
        var old=pool.Where(p=>p.Value.ready && p.Value.lastUsed!=Time.frameCount)
                    .OrderBy(p=>p.Value.lastUsed).FirstOrDefault();
        if(old.Value==null)return;
        pool.Remove(old.Key);
        var cast=old.Value;
        ReleaseProbe(cast);
        cast.handler?.Dispose();
        if(cast.avatar)Destroy(cast.avatar);
        foreach(var skin in cast.skins)Destroy(skin.sharedMesh);
        foreach(var mat in cast.materials){failedMaterials.Remove(mat);Destroy(mat);}
        foreach(var edge in cast.outlines)Destroy(edge.material);
        Destroy(cast.root.gameObject);
        var used=new HashSet<Texture>();
        foreach(var entry in pool.Values)foreach(var material in entry.materials)
            foreach(string slot in new[]{"_BaseMap","_ShadeMap","_DefMap","_LayerMap","_EmissionMap"})used.Add(material.GetTexture(slot));
        foreach(var key in maps.Keys.Where(k=>k.StartsWith("t_chr_")&&!used.Contains(maps[k])).ToArray()){
            Destroy(maps[key]);
            maps.Remove(key);
        }
    }

    // The full-body rig zeros horizontal hip motion and places Reference
    // on Move after IK. Keep the vertical component from the humanoid.
    static void ApplyMove(Cast cast,float[] move) {
        if(move?.Length!=3 || !cast.bones.TryGetValue("Hips",out var hips) ||
           !cast.bones.TryGetValue("Reference",out var reference) ||
           !cast.bones.TryGetValue("Move",out var marker))return;
        marker.localPosition=Vec(move);
        hips.localPosition=new Vector3(0,hips.localPosition.y,0);
        reference.position=marker.position;
    }

    static void ApplyBody(Cast cast,float[] human,int offset,bool studio) {
        if(cast.bones.TryGetValue("Reference",out var reference))reference.localPosition=Vector3.zero;
        Array.Copy(human,offset+42,cast.pose.muscles,0,95);
        // Studio turns around a fixed floor mark before avatar scaling.
        cast.pose.bodyPosition=studio?new Vector3(0,human[offset+8],0):Vec(human,offset+7);
        cast.pose.bodyRotation=Rot(human,offset+10);
        cast.handler.SetHumanPose(ref cast.pose);
    }

    // The ADV RawImage is fitted as a 16:9 rect even for 2:1 source textures.
    // The canvas uses Expand against a 1920 x 1080 reference in both orientations.
    static Vector4 BackdropLayout(Vector2 shift,Vector2 zoom,int width,int height,bool bitmap) {
        float scale=Mathf.Min(width/1920f,height/1080f);
        // Landscape backgrounds occupy the reference rect in the displayed
        // canvas. The even-pixel target used by the 3D lens can have a
        // slightly different aspect ratio. Portrait bitmaps cover the height.
        float x=width>=height ? 1920f*scale/width : bitmap ? (16f/9f)*height/width : 1;
        return new Vector4(shift.x*scale/width,shift.y*scale/height,zoom.x*x,zoom.y);
    }

    static void PlaceRoot(Transform root,TransformData pose) {
        root.position=pose?.position??Vector3.zero;
        root.eulerAngles=pose?.rotation??Vector3.zero;
        root.localScale=pose?.scale??Vector3.one;
    }

    static string CastKey(Actor a) => a.id+"/"+a.body+"/"+a.hair+"/"+a.face+"/"+a.prop+
        (a.extras?.Length>0?"/"+string.Join("/",a.extras):"");

    // Only the active studio model is interactive. Test the current skinned
    // triangles on demand, including accessories and animated sleeves. No
    // physics objects or per-frame readback are required for picking.
    Cast studioActor;
    [Preserve] public void PickModel(string point) {
#if UNITY_WEBGL && !UNITY_EDITOR
        if(studioActor==null || lastWaiting || lastMissing)return;
        var uv=JsonUtility.FromJson<Vector2>(point);
        var ray=lens.ViewportPointToRay(new Vector3(uv.x,uv.y,0));
        var mesh=new Mesh();
        var positions=new List<Vector3>();
        var indices=new List<int>();
        try {
            foreach(var skin in studioActor.skins) {
                if(!skin.enabled || !skin.bounds.IntersectRay(ray))continue;
                skin.BakeMesh(mesh);
                mesh.GetVertices(positions);
                var local=skin.transform.worldToLocalMatrix;
                var origin=local.MultiplyPoint3x4(ray.origin);
                var dir=local.MultiplyVector(ray.direction);
                for(int sub=0;sub<mesh.subMeshCount;sub++) {
                    mesh.GetTriangles(indices,sub);
                    for(int i=0;i<indices.Count;i+=3) {
                        var a=positions[indices[i]];
                        var e=positions[indices[i+1]]-a;
                        var f=positions[indices[i+2]]-a;
                        var h=Vector3.Cross(dir,f);
                        float det=Vector3.Dot(e,h);
                        if(Mathf.Abs(det)<1e-10f)continue;
                        var offset=origin-a;
                        float u=Vector3.Dot(offset,h)/det;
                        if(u<0 || u>1)continue;
                        var q=Vector3.Cross(offset,e);
                        float v=Vector3.Dot(dir,q)/det;
                        if(v>=0 && u+v<=1 && Vector3.Dot(f,q)/det>0) {
                            ReplayModelHit();
                            return;
                        }
                    }
                }
            }
        } finally { Destroy(mesh); }
#endif
    }

    [Preserve] public void Show(string json)
    {
#if UNITY_WEBGL && !UNITY_EDITOR
        WakeRenderer();
#endif
        var f = JsonUtility.FromJson<Frame>(json);
        missing=reflectionMissing || backdropFailed || failedSets.Contains(f.environment??"")
            || incompleteScenes.Contains(f.environment??"");
        SetCamera(f);
        modelAA=f.modelAA;
        modelDisplay=new Vector2Int(f.displayWidth,f.displayHeight);
        scenery.SetFloat("_Studio",f.studio?(f.studioGrid?2:1):0);
        // The viewer grid replaces the room behind the idol. Keep its white
        // point below the scene's bloom threshold so it cannot veil the actor.
        if(f.studioGrid)scenery.SetFloat("_GridWhite",f.lighting?.bloomIntensity>0 && f.lighting.bloomThreshold>0
            ? Mathf.Min(1,f.lighting.bloomThreshold) : 1);
        // The capture is displayed on the ADV canvas. Its lens must not
        // override the main physical camera's focus or its 24 mm vertical gate.
        float sensor=Screen.width<Screen.height&&!f.studioGrid&&(f.studio||f.clock<0)?34:24;
        focusLens=f.camera;
        bool waiting=!string.IsNullOrEmpty(f.environment) && !failedSets.Contains(f.environment)
            && (!sets.TryGetValue(f.environment,out var bg) || !bg);
        bool live=IsConcert(f);
        RequestEye(live);
        waiting|=reflectionsPending>0||loadingBackdrop;
        var shift=f.layout?.position??Vector2.zero;
        var zoom=f.layout?.scale??Vector2.one;
        if(zoom.x==0 || zoom.y==0)zoom=Vector2.one;
        int width=f.displayWidth>0?f.displayWidth:Screen.width;
        int height=f.displayHeight>0?f.displayHeight:Screen.height;
        scenery.SetVector("_Layout",BackdropLayout(shift,zoom,width,height,bitmap!=null));
        scenery.SetFloat("_Angle",(f.layout?.angle??0)*Mathf.Deg2Rad);
        var tr=f.camera?.transform;
        transform.position=tr?.position??new Vector3(0,1.35f,3);
        transform.eulerAngles=tr?.rotation??new Vector3(0,180,0);
        lens.fieldOfView=Camera.FocalLengthToFieldOfView(Mathf.Max(1,f.camera?.focalLength??100),sensor);
        if(f.story) {
            if(f.camera?.quaternion?.Length==4) transform.rotation=Rot(f.camera.quaternion);
            // Legacy ADV lenses omit the gates. Keep the near wall outside
            // the entire view cone, including the edges of the 120 mm office cut.
            lens.nearClipPlane=f.camera?.nearClipPlane>0?f.camera.nearClipPlane:(f.direct ? .125f : .1f);
            if(f.camera?.farClipPlane>lens.nearClipPlane)lens.farClipPlane=f.camera.farClipPlane;
        }
        if(live)ConcertCamera(f);
        ApplyLighting(f.lighting,live);
        shadowRotation=LocalShadowRotation(f.lighting,transform.rotation,live?f.concert.realLights:null);
        // The outline pass receives the unscaled extra directional light.
        Shader.SetGlobalVector("_OutlineFillColor",f.environment!=null &&
            fillLights.TryGetValue(f.environment,out var fill)?fill:Vector3.zero);
        // ADV fades the rendered scene below the message canvas.
        Color tint=Color.black;
        if(f.fade>0 && !string.IsNullOrEmpty(f.fadeColor))
            ColorUtility.TryParseHtmlString(f.fadeColor,out tint);
        tint=tint.linear;
        tint.a=Mathf.Clamp01(f.fade);
        waiting|=PreparePictures(f,tint);
        var breeze=WindForce(f.wind,(float)f.clock);
        actorsInShot.Clear();
        var previousStudioActor=studioActor;
        studioActor=null;
        ++viewNumber;
        foreach(var a in f.actors) {
            var key=CastKey(a);
            if(!pool.TryGetValue(key,out var cast)) {
                if(episode) { missing=true;continue; }
                cast=pool[key]=new Cast {root=new GameObject(a.id).transform};
                StartCoroutine(Load(cast,a));
            }
            cast.lastUsed=Time.frameCount;
            if(!cast.ready){waiting|=!cast.failed;missing|=cast.failed;continue;}
            cast.visibleIn=viewNumber;
            actorsInShot.Add((cast,a.opacity));
            if(failedMaterials.Count>0 && cast.materials.Any(failedMaterials.Contains))missing=true;
            if(f.studio && f.studioGrid)studioActor=cast;
            PlaceRoot(cast.root,a.transform);
            if(a.standalone)ApplyBones(cast,a.bones);
            if(a.human.Length==0 && a.move?.Length==3)
                cast.root.position+=cast.root.TransformVector(Vec(a.move));
            if(cast.handler!=null) {
                if(a.human.Length==137) {
                    // A seek restarts the mechanical simulation. A short gap
                    // advances it only for ticks not yet consumed by Unity.
                    if(a.history!=null && f.clock>=0){
                        bool reset=a.restartSwing||cast.rig.NeedsReset(f.clock);
                        for(int i=0;i<a.history.Length;i++){
                            double tick=f.clock-(a.history.Length-i)/60.0;
                            if(!reset && !cast.rig.Pending(tick))continue;
                            var keyframe=a.history[i];
                            // Evaluate the gaze and swing in the placement active at
                            // this tick. SecondaryRig transports the tips across cuts.
                            PlaceRoot(cast.root,keyframe.hasPlacement?keyframe.placement:a.transform);
                            ApplyBody(cast,keyframe.human,0,false);
                            if(keyframe.ik!=null)ConcertIK(cast,keyframe.human,keyframe.move,keyframe.ik);
                            Aim(cast,keyframe.look,keyframe.cameraPosition,keyframe.move);
                            ApplyMove(cast,keyframe.move);
                            cast.rig.Pose(cast,tick,reset,wind:breeze);
                            Speech(cast,keyframe.speech);
                            reset=false;
                        }
                        PlaceRoot(cast.root,a.transform);
                    }
                    ApplyBody(cast,a.human,0,f.studio);
                    if(a.ik!=null)ConcertIK(cast,a.human,a.move,a.ik);
                } else {
                    Array.Clear(cast.pose.muscles,0,95);
                    cast.pose.muscles[39]=cast.pose.muscles[48]=-.78f;
                    cast.pose.muscles[42]=cast.pose.muscles[51]=.86f;
                    cast.pose.bodyPosition=new Vector3(0,.98f,0);
                    cast.pose.bodyRotation=Quaternion.identity;
                    cast.handler.SetHumanPose(ref cast.pose);
                }
            }
            Aim(cast,a.look,transform.position,f.studio?null:a.move);
            if(!f.studio && a.human.Length==137)ApplyMove(cast,a.move);
            if(a.grip?.current?.Length==6 && cast.bones.TryGetValue("LeftHand1_I",out var grip))
                ApplyGrip(grip,a.grip);
            if(a.gripRight?.current?.Length==6 && cast.bones.TryGetValue("RightHand1_I",out var rightGrip))
                ApplyGrip(rightGrip,a.gripRight);
            // Voice motion rotates the solved hair with the head. Feeding it
            // into the swing solver would also accelerate the tips each tick.
            // A cached outfit can return at exactly its old clock. Settle it
            // in the centred fitting pose once, even while playback is paused.
            cast.rig?.Pose(cast,f.clock>=0?f.clock:a.elapsed,
                          a.restartSwing && (a.history==null||a.history.Length==0),
                          enterStudio:studioActor==cast && previousStudioActor!=cast,wind:breeze);
            Speech(cast,a.speech);
            // Keep the rest of the cast posed while hidden, including hair
            // simulation, so restoring the group never needs a reload.
            if(live && f.concert.solo && f.concert.followFraming>0 &&
               f.concert.focusActor>=0 && f.concert.focusActor<f.actors.Length &&
               a!=f.actors[f.concert.focusActor])continue;
            if(!cast.bones.TryGetValue("Head",out var head))head=cast.root;
            ApplyTint(cast,a.tint);
            if(cast.highlightMaterial)
                cast.highlightMaterial.SetFloat("_HighlightOffsetY",HighlightOffset(cast.eyeHighlights,a));
            var layers=SweatLayers(a.sweat);
            foreach(var mat in cast.sweatMaterials)mat.SetVector("_LayerWeight",layers);
            foreach(var mat in cast.materials){
                mat.SetFloat("_Opacity",a.opacity);
                mat.SetFloat("_AlphaControl",a.rouge);
                if(mat.shader==hairShader){
                    mat.SetVector("_HeadForward",head.forward);
                    mat.SetVector("_HeadUp",head.up);
                }
            }
            foreach(var skin in cast.skins) {
                var asset=cast.assets[skin];
                bool show=!(a.hideProp && asset==a.prop) && (a.hidden==null||Array.IndexOf(a.hidden,asset)<0);
                if(skin.enabled!=show)skin.enabled=show;
            }
            frameWeights.Clear();
            if(a.hashes!=null && a.values!=null)
                for(int i=0;i<a.hashes.Length && i<a.values.Length;i++)frameWeights[a.hashes[i]]=a.values[i];
            foreach(var binding in cast.bindings) {
                frameWeights.TryGetValue(binding.hash,out float value);
                if(binding.previous==value)continue;
                binding.previous=value;
                binding.skin.SetBlendShapeWeight(binding.index,100*value);
            }
            if(cast.angleTarget && cast.corrections.Count>0) {
                var corrections=FaceAngles(cast.angleTarget.rotation,transform.localRotation,cast.angleCurves);
                foreach(var (skin,index,axis) in cast.corrections)
                    skin.SetBlendShapeWeight(index,corrections[axis]*100);
            }
        }
        // A prepared episode may retain dozens of outfits. Disable only
        // the actors that actually left this shot, once per change.
        foreach(var cast in pool.Values) {
            if(cast.visibleIn==0 || cast.visibleIn==viewNumber)continue;
            cast.visibleIn=0;
            foreach(var skin in cast.skins)skin.enabled=false;
        }
        if(live)ConcertFocus(f);
        waiting|=ShowEffects(f);
        if(!episode && f.resident?.Length>0)foreach(var member in pool.Values)
            if(Array.IndexOf(f.resident,member.root.name)>=0)member.lastUsed=Time.frameCount;
        isStory=f.story;
        storyWaiting=waiting;
        if(!episode)TrimPool(f.actors.Length);
#if UNITY_WEBGL && !UNITY_EDITOR
        pendingStamp=waiting||missing?-1:f.stamp;
        if(!waiting)ReportAssets(false,live || f.story);
        if(firstFrame || lastWaiting!=waiting || lastMissing!=missing){
            firstFrame=false;
            lastWaiting=waiting;
            lastMissing=missing;
            ReplayStatus(waiting?1:0,missing?1:0);
        }
        if(waiting)ReportAssets(true,live || f.story);
#endif
    }
    void ReleaseView(){
        if(!sceneView)return;
        if(capture)capture.targetTexture=null;
        if(scenery && scenery.mainTexture==sceneView)scenery.mainTexture=null;
        sceneView.Release();
        Destroy(sceneView);
        sceneView=null;
    }
    void OnDestroy(){
#if UNITY_WEBGL && !UNITY_EDITOR
        WakeRenderer();
#endif
        ReleaseFlareHistory();
        if(lastStoryImage){lastStoryImage.Release();Destroy(lastStoryImage);}
        if(overlay)Destroy(overlay);
        if(saved){saved.Release();Destroy(saved);}
        foreach(var image in images.Values)if(image)Destroy(image);
        if(actorCube)Destroy(actorCube);
        if(eyeCube)Destroy(eyeCube);
        if(liveEyeCube)Destroy(liveEyeCube);
        if(defocus)Destroy(defocus);
        if(episode) {
            ReleaseLiveEffects();
            foreach(var room in sets.Values)if(room)Destroy(room);
            foreach(var asset in setAssets)if(asset)Destroy(asset);
            foreach(var map in maps.Values)if(map)Destroy(map);
        } else if(currentSet!=null)ReleaseSet();
        Shader.DisableKeyword("CONCERT_LIGHTS");
        if(concertMonitor)Destroy(concertMonitor);
        ReleaseShadows();
        if(outlines!=null){
            if(lens)lens.RemoveCommandBuffer(CameraEvent.AfterForwardOpaque,outlines);
            outlines.Release();
        }
        ReleaseView();
        foreach(var cast in pool.Values){
            ReleaseProbe(cast);
            cast.handler?.Dispose();
        }
    }
}
