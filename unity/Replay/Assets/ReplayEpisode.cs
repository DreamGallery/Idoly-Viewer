using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.Scripting;

public partial class Replay
{
    [Serializable] class Episode {
        public Actor[] actors;
        public string[] rooms, images, effects;
        public bool concert, audience;
    }
    bool episode, episodeAudience, episodeReady;
    readonly Dictionary<string,Part> sharedParts = new Dictionary<string,Part>();
    readonly Dictionary<string,int> partUses = new Dictionary<string,int>();

#if UNITY_WEBGL && !UNITY_EDITOR
    [System.Runtime.InteropServices.DllImport("__Internal")]
    static extern void ReplayPrepared(int loaded, int total, int failed);
#else
    static void ReplayPrepared(int loaded, int total, int failed) {}
#endif

    static IEnumerable<string> PartsOf(Actor actor) =>
        new[]{actor.body,actor.face,actor.hair,actor.prop}.Concat(actor.extras??Array.Empty<string>())
            .Where(s=>!string.IsNullOrEmpty(s)).Distinct();

    [Preserve] public void PrepareEpisode(string json)
    {
        if(episode)return;
        episode=true;
        StartCoroutine(PrepareEpisodeAssets(JsonUtility.FromJson<Episode>(json)));
    }

    void LoadedEpisodeItem(int loaded, int total)
    {
#if UNITY_WEBGL && !UNITY_EDITOR
        ReportAssets(false,false);
#endif
        ReplayPrepared(loaded,total,0);
    }

    // Script rooms, the optional LIVE and both sides of a choice belong to
    // one player. Never evict their materials on a seek or a camera change.
    IEnumerator PrepareEpisodeAssets(Episode plan)
    {
        var cast=plan.actors??Array.Empty<Actor>();
        var rooms=plan.rooms??Array.Empty<string>();
        var pictures=plan.images??Array.Empty<string>();
        var bundles=plan.effects??Array.Empty<string>();
        int loaded=0, total=1+cast.Length+rooms.Length+pictures.Length+bundles.Length;
        episodeAudience=plan.audience;
        ReplayPrepared(0,total,0);
        RequestEye(false);
        if(plan.concert)RequestEye(true);
        foreach(var actor in cast)
            foreach(string part in PartsOf(actor))
                partUses[part]=partUses.TryGetValue(part,out int count)?count+1:1;
        foreach(var actor in cast) {
            var member=pool[CastKey(actor)]=new Cast {root=new GameObject(actor.id).transform};
            yield return Load(member,actor);
            if(!member.ready || member.failed || failedMaterials.Count>0) {
                ReplayPrepared(loaded,total,1);
                yield break;
            }
            LoadedEpisodeItem(++loaded,total);
        }
        sharedParts.Clear();
        partUses.Clear();
        foreach(string name in rooms) {
            yield return PrepareSet(name);
            if(!sets.TryGetValue(name,out var room) || !room || incompleteScenes.Contains(name) || failedMaterials.Count>0) {
                ReplayPrepared(loaded,total,1);
                yield break;
            }
            LoadedEpisodeItem(++loaded,total);
        }
        foreach(string name in pictures) {
            yield return LoadPicture(name);
            if(failedImages.Contains(name)) { ReplayPrepared(loaded,total,1); yield break; }
            LoadedEpisodeItem(++loaded,total);
        }
        foreach(string name in bundles) {
            yield return LoadEffect(name);
            if(failedEffects.Contains(name)) { ReplayPrepared(loaded,total,1); yield break; }
            LoadedEpisodeItem(++loaded,total);
        }
        while(pending.Count>0 || reflectionsPending>0)yield return null;
        // Texture consumers waiting on a shared download bind it on the
        // next coroutine tick, after its owner has removed the pending key.
        yield return null;
        episodeReady=!missing && !reflectionMissing && failedMaterials.Count==0;
#if UNITY_WEBGL && !UNITY_EDITOR
        ReportAssets(false,false);
#endif
        ReplayPrepared(total,total,episodeReady?0:1);
    }

    [Preserve] public void BeginSegment(string unused)
    {
        firstFrame=true;
        lastView=null;
        savedAt=-1;
        Background("");
#if UNITY_WEBGL && !UNITY_EDITOR
        WakeRenderer();
        pendingStamp=presentedStamp=-1;
#endif
    }

    void SelectEpisodeRoom(string name)
    {
        if(currentSet==name)return;
        if(currentSet!=null && sets.TryGetValue(currentSet,out var previous) && previous)
            previous.SetActive(false);
        currentSet=requestedSet=name;
        lastView=null;
        if(name!=null && !sets.ContainsKey(name)) {
            failedSets.Add(name);
            missing=true;
        }
    }
}
