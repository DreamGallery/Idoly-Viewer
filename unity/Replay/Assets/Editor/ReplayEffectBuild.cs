#pragma warning disable 0649
using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using UnityEngine;
using UnityEditor;
using Object = UnityEngine.Object;

public static class ReplayEffectBuild {
 [Serializable] class Library { public string[] names; }
 [Serializable] class Package { public Mat[] materials; public int systems; }
 [Serializable] class Map { public string key,png; public Vector2 scale, offset; }
 [Serializable] class Mat {
  public string name;
  public Map[] textures;
  public Color tint,crunch;
  public bool premul,fetchAlpha,hasCrunch,distort,custom;
  public int queue;
  public float normal,SrcBlend,DstBlend,ZWrite,ZTest,Cull,ColorMask,WorldNormalPower,DistortionPower,OffsetUnits,OffsetFactor;
 }
 static Shader shader;
 const string Root="Assets/Rebuilt/";
 static string Read(string name) => File.ReadAllText("../raw/"+name+".json");
 static T Save<T>(T obj,string path) where T: Object {
  AssetDatabase.CreateAsset(obj,path);
  return obj;
 }
 static Material Make(Mat item,string folder,int i) {
  var mat=new Material(shader){name=item.name,renderQueue=item.queue};
  mat.SetVector("_Tint",item.tint);
  mat.SetVector("_CrunchParams",item.crunch);
  mat.SetVector("_Flags",new Vector4(item.premul?1:0,item.fetchAlpha?1:0,item.hasCrunch?1:0,item.distort?1:0));
  mat.SetVector("_Mode",new Vector4(item.custom?1:0,item.normal,item.WorldNormalPower,item.DistortionPower));
  mat.SetFloat("_SrcBlend",item.SrcBlend);
  mat.SetFloat("_DstBlend",item.DstBlend);
  mat.SetFloat("_ZWrite",item.ZWrite);
  mat.SetFloat("_ZTest",item.ZTest);
  mat.SetFloat("_ColorMask",item.ColorMask);
  mat.SetFloat("_Cull",item.Cull);
  mat.SetFloat("_OffsetFactor",item.OffsetFactor);
  mat.SetFloat("_OffsetUnits",item.OffsetUnits);
  foreach(var src in item.textures) {
   var p=Root+Path.GetFileNameWithoutExtension(src.png)+".asset";
   var tex=AssetDatabase.LoadAssetAtPath<Texture2D>(p);
   if(!tex) {
    tex=new Texture2D(2,2,TextureFormat.RGBA32,true,false);
    if(!tex.LoadImage(File.ReadAllBytes("../texture/"+src.png)))throw new Exception("Unreadable texture "+src.png);
    tex.name=src.png;
    tex.wrapMode=TextureWrapMode.Repeat;
    tex.filterMode=FilterMode.Bilinear;
    Save(tex,p);
   }
   mat.SetTexture(src.key,tex);
   mat.SetTextureScale(src.key,src.scale);
   mat.SetTextureOffset(src.key,src.offset);
  }
  return Save(mat,folder+"m"+i+".mat");
 }
 static int processed;
 static string Rebuild(string key) {
  var spec=JsonUtility.FromJson<Package>(Read(key));
  var folder=Root+key+"/";
  var file=folder+key+".prefab";
  if(!AssetDatabase.IsValidFolder(folder.TrimEnd('/')))AssetDatabase.CreateFolder(Root.TrimEnd('/'),key);
  var ab=AssetBundle.LoadFromFile(Path.GetFullPath("../raw/"+key));
  if(!ab)throw new Exception("No source "+key);
  GameObject go=null;
  try {
   go=Object.Instantiate(ab.LoadAllAssets<GameObject>().Single());
   go.name=key;
   var systems=go.GetComponentsInChildren<ParticleSystem>(true);
   if(systems.Length!=spec.systems)throw new Exception("System count "+key);
   var mats=spec.materials.Select((m,i)=>(m.name,mat:Make(m,folder,i))).ToDictionary(x=>x.name,x=>x.mat);
   var meshes=new Dictionary<Mesh,Mesh>();
   Mesh Clone(Mesh src){
    if(!src)return null;
    if(!meshes.TryGetValue(src,out var clone)){
     clone=Object.Instantiate(src);
     clone.hideFlags=HideFlags.None;
     meshes.Add(src,Save(clone,folder+"mesh"+meshes.Count+".asset"));
    }
    return clone;
   }
   foreach(var tr in go.GetComponentsInChildren<Transform>(true))tr.gameObject.layer=0;
   foreach(var ps in systems) {
    var main=ps.main;
    main.stopAction=ParticleSystemStopAction.None;
    main.playOnAwake=false;
    main.cullingMode=ParticleSystemCullingMode.AlwaysSimulate;
    var shape=ps.shape;
    if(shape.mesh)shape.mesh=Clone(shape.mesh);
   }
   foreach(var r in go.GetComponentsInChildren<ParticleSystemRenderer>(true)){
    r.sharedMaterials=r.sharedMaterials.Select(x=>x?mats[x.name]:null).ToArray();
    if(r.meshCount>0){
     var parts = new Mesh[r.meshCount];
     r.GetMeshes(parts);
     r.SetMeshes(parts.Select(Clone).ToArray());
    }
    r.enableGPUInstancing=false;
   }
   PrefabUtility.SaveAsPrefabAsset(go,file,out bool saved);
   if(!saved)throw new Exception("Failed saving "+key);
   processed+=spec.systems;
   Debug.Log("FX_EXPORTED "+key+" systems="+systems.Length+" materials="+mats.Count+" meshes="+meshes.Count);
   return file;
  } finally {
   if(go)Object.DestroyImmediate(go);
   ab.Unload(true);
  }
 }
 public static void Run(){
  shader=AssetDatabase.LoadAssetAtPath<Shader>("Assets/AdvParticle.shader");
  if(!shader)throw new Exception("No shader");
  if(!AssetDatabase.IsValidFolder(Root.TrimEnd('/')))AssetDatabase.CreateFolder("Assets","Rebuilt");
  if(PlayerSettings.colorSpace!=ColorSpace.Linear)PlayerSettings.colorSpace=ColorSpace.Linear;
  var names=JsonUtility.FromJson<Library>(Read("sources")).names;
  var builds=names.Select(name=>new AssetBundleBuild{
   assetBundleName=name+".bundle",assetNames=new[]{Rebuild(name)},addressableNames=new[]{name}
  }).ToArray();
  AssetDatabase.SaveAssets();
  AssetDatabase.Refresh();
  Debug.Log("FX_READY bundles="+builds.Length+" systems="+processed);
  Directory.CreateDirectory("../built");
  var manifest=BuildPipeline.BuildAssetBundles("../built",builds,
   BuildAssetBundleOptions.ChunkBasedCompression|BuildAssetBundleOptions.StrictMode, BuildTarget.WebGL);
  if(!manifest || manifest.GetAllAssetBundles().Length!=names.Length)throw new Exception("Missing WebGL bundles");
  Directory.CreateDirectory("../export");
  foreach(var b in builds) {
   if(manifest.GetAllDependencies(b.assetBundleName).Length!=0)throw new Exception("Nonstandalone "+b.assetBundleName);
   File.Copy("../built/"+b.assetBundleName,"../export/"+b.assetBundleName,true);
  }
  Debug.Log("FX_DONE "+builds.Length);
 }
}
