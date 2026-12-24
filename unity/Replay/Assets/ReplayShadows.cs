using UnityEngine;
using UnityEngine.Rendering;

public partial class Replay
{
    const string ActorShadows="REPLAY_ACTOR_SHADOWS";
    const int ShadowSize=2048;
    static readonly Quaternion ShadowRotation=Quaternion.Euler(7,7,0);
    Quaternion shadowRotation=ShadowRotation;

    // The projection volume is fitted in camera space, including when its
    // light is fixed to a world-space MatCap or the main stage directional.
    static Quaternion LocalShadowRotation(Lighting settings,Quaternion camera,StageLight[] lights) {
        if(settings?.shadowAngle?.Length!=2)return ShadowRotation;
        var angle=settings.shadowAngle;
        if(settings.shadowMode==1 && settings.mainLightAngle?.Length==2) {
            angle=settings.mainLightAngle;
            if(settings.mainLightSpace==1)
                return Quaternion.Inverse(camera)*Quaternion.Euler(angle[0],angle[1],0);
        } else if(settings.shadowMode==2 && lights!=null) {
            StageLight main=null;
            foreach(var light in lights)
                if(light.type==1 && light.intensity>(main?.intensity??0) && light.direction?.Length==3)
                    main=light;
            if(main!=null && Vec(main.direction).sqrMagnitude>1e-8f)
                return Quaternion.Inverse(camera)*Quaternion.LookRotation(Vec(main.direction));
        }
        return Quaternion.Euler(angle[1],-angle[0],0);
    }
    readonly Plane[] shadowPlanes=new Plane[6];
    readonly Vector3[] shadowCorners=new Vector3[4];
    CommandBuffer shadowCommands;
    RenderTexture shadowDepth;

    static Vector3 RotatedExtents(Matrix4x4 m,Vector3 e) {
        return new Vector3(
            Mathf.Abs(m.m00)*e.x+Mathf.Abs(m.m01)*e.y+Mathf.Abs(m.m02)*e.z,
            Mathf.Abs(m.m10)*e.x+Mathf.Abs(m.m11)*e.y+Mathf.Abs(m.m12)*e.z,
            Mathf.Abs(m.m20)*e.x+Mathf.Abs(m.m21)*e.y+Mathf.Abs(m.m22)*e.z);
    }

    // ADV uses a single camera-relative shadow volume shared by all actors.
    // Work in camera-local coordinates (positive Z in front) until projection.
    static bool ShadowVolume(Bounds bounds, Matrix4x4 cameraInverse, Vector3[] corners, Quaternion rotation,
                             out Bounds volume, out Vector4 filter) {
        bounds.Expand(.1f);
        var center=cameraInverse.MultiplyPoint3x4(bounds.center);
        var extent=RotatedExtents(cameraInverse,bounds.extents);
        var min=center-extent;
        var max=center+extent;
        min.z=Mathf.Max(0,min.z);
        max.z=Mathf.Min(max.z,min.z+2);
        min.x=Mathf.Max(min.x,corners[0].x*max.z);
        min.y=Mathf.Max(min.y,corners[0].y*max.z);
        max.x=Mathf.Min(max.x,corners[2].x*max.z);
        max.y=Mathf.Min(max.y,corners[2].y*max.z);
        volume=default;
        filter=default;
        if(min.x>=max.x || min.y>=max.y || min.z>=max.z)return false;
        volume.SetMinMax(min,max);
        volume.extents=RotatedExtents(Matrix4x4.Rotate(rotation),volume.extents);
        float far2=max.z*max.z, start=Mathf.Lerp(min.z*min.z,far2,.7f);
        float scale=1/Mathf.Max(1e-6f,far2-start);
        filter=new Vector4(.5f/ShadowSize,scale,-start*scale,0);
        return true;
    }

    // Use the prefab boxes for the face, the bones for the body, and both
    // for the hair. Older exports have only the live renderer bone lists.
    static void BindShadowPart(Cast actor,Part part,bool includeBones) {
        if(part.shadowBox?.Length==6 && !string.IsNullOrEmpty(part.shadowRoot) &&
           actor.bones.TryGetValue(part.shadowRoot,out var root)) {
            var box=new Bounds();
            box.SetMinMax(Vec(part.shadowBox),Vec(part.shadowBox,3));
            actor.shadowBoxes.Add((root,box));
        } else includeBones=true;
        if(includeBones)foreach(var mesh in part.meshes)foreach(var bone in mesh.bones) {
            if(actor.bones.TryGetValue(bone,out var joint))actor.shadowBones.Add(joint);
        }
    }

    // CommandBuffer.DrawRenderer bypasses normal camera culling. Check each
    // deformed mesh once for its contiguous submeshes, after skinning.
    bool InVolume(SkinnedMeshRenderer skin,float margin) {
        if(!skin.enabled)return false;
        var bounds=skin.bounds;
        if(bounds.size==Vector3.zero)return true;
        bounds.Expand(2*margin);
        return GeometryUtility.TestPlanesAABB(shadowPlanes,bounds);
    }

    void DrawOutlines() {
        outlines.Clear();
        SkinnedMeshRenderer previous=null;
        bool draw=false;
        foreach(var (actor,opacity) in actorsInShot)foreach(var edge in actor.outlines) {
            if(edge.skin!=previous) {
                previous=edge.skin;
                draw=InVolume(previous,.02f);
            }
            if(!draw)continue;
            edge.material.SetFloat("_Opacity",opacity);
            outlines.DrawRenderer(edge.skin,edge.material,edge.submesh,0);
        }
    }

    bool VisibleBounds(out Bounds world) {
        bool found=false;
        world=default;
        foreach(var (actor,_) in actorsInShot) {
            if(!actor.ready || actor.skins.Count==0 || !actor.skins[0].enabled)continue;
            bool any=false;
            var boxWorld=new Bounds();
            foreach(var bone in actor.shadowBones) {
                if(any)boxWorld.Encapsulate(bone.position);
                else {boxWorld=new Bounds(bone.position,Vector3.zero); any=true;}
            }
            foreach(var (root,box) in actor.shadowBoxes) {
                var m=root.localToWorldMatrix;
                var bounds=new Bounds(m.MultiplyPoint3x4(box.center),2*RotatedExtents(m,box.extents));
                if(any)boxWorld.Encapsulate(bounds);
                else {boxWorld=bounds; any=true;}
            }
            if(!any || !GeometryUtility.TestPlanesAABB(shadowPlanes,boxWorld))continue;
            if(found)world.Encapsulate(boxWorld);
            else {world=boxWorld; found=true;}
        }
        return found;
    }

    // Use the same post-animation transforms for projection and depth.
    // The shadow pass reuses their geometry, including blend shapes and cutouts.
    void OnPreRender() {
        shadowCommands?.Clear();
        Shader.DisableKeyword(ActorShadows);
        GeometryUtility.CalculateFrustumPlanes(lens,shadowPlanes);
        DrawOutlines();
        if(currentLighting==null || !SystemInfo.SupportsRenderTextureFormat(RenderTextureFormat.Shadowmap))
            return;
        if(!VisibleBounds(out var bounds))return;
        lens.CalculateFrustumCorners(new Rect(0,0,1,1),1,Camera.MonoOrStereoscopicEye.Mono,shadowCorners);
        if(!ShadowVolume(bounds,transform.worldToLocalMatrix,shadowCorners,shadowRotation,out var volume,out var filter))return;
        if(!shadowDepth) {
            shadowDepth=new RenderTexture(ShadowSize,ShadowSize,16,RenderTextureFormat.Shadowmap,RenderTextureReadWrite.Linear) {
                filterMode=FilterMode.Bilinear, wrapMode=TextureWrapMode.Clamp, name="Actor depth"
            };
            shadowCommands=new CommandBuffer {name="Actor shadows"};
            lens.AddCommandBuffer(CameraEvent.BeforeForwardOpaque,shadowCommands);
        }
        if(!shadowDepth.IsCreated() && !shadowDepth.Create())return;
        var rotation=transform.rotation*shadowRotation;
        var position=transform.TransformPoint(volume.center);
        var view=Matrix4x4.Scale(new Vector3(1,1,-1))*Matrix4x4.TRS(position,rotation,Vector3.one).inverse;
        var r=volume.extents;
        var proj=Matrix4x4.Ortho(-r.x,r.x,-r.y,r.y,-r.z,r.z);
        var light=rotation*Vector3.back;
        shadowCommands.SetGlobalMatrix("_ActorLightVP",GL.GetGPUProjectionMatrix(proj,true)*view);
        shadowCommands.SetGlobalVector("_ActorLight",new Vector4(light.x,light.y,light.z,2*r.x/ShadowSize));
        shadowCommands.SetRenderTarget(shadowDepth);
        shadowCommands.ClearRenderTarget(true,false,Color.clear);
        // Off-camera actors can still cast into the shot. Clip in the
        // light's own volume, with room for the bias in ACTORDEPTH.
        GeometryUtility.CalculateFrustumPlanes(proj*view,shadowPlanes);
        SkinnedMeshRenderer previous=null;
        bool draw=false;
        foreach(var (actor,_) in actorsInShot)foreach(var part in actor.casters) {
            if(part.skin!=previous) {
                previous=part.skin;
                draw=InVolume(previous,7*2*r.x/ShadowSize);
            }
            if(draw)
                shadowCommands.DrawRenderer(part.skin,part.material,part.submesh,part.pass);
        }
        // Convert signed clip coordinates to texture coordinates once for all
        // receivers. The depth comparison sampler handles the device Z test.
        if(SystemInfo.usesReversedZBuffer)proj.SetRow(2,-proj.GetRow(2));
        var tex=Matrix4x4.Scale(Vector3.one*.5f);
        tex.SetColumn(3,new Vector4(.5f,.5f,.5f,1));
        shadowCommands.SetGlobalMatrix("_WorldToActorShadow",tex*proj*view);
        shadowCommands.SetGlobalVector("_ActorShadowFilter",filter);
        shadowCommands.SetGlobalTexture("_ActorShadowmapTexture",shadowDepth);
        Shader.EnableKeyword(ActorShadows);
    }

    void ReleaseShadows() {
        Shader.DisableKeyword(ActorShadows);
        if(shadowCommands!=null) {
            if(lens)lens.RemoveCommandBuffer(CameraEvent.BeforeForwardOpaque,shadowCommands);
            shadowCommands.Release();
        }
        if(shadowDepth) {
            shadowDepth.Release();
            Destroy(shadowDepth);
        }
    }
}
