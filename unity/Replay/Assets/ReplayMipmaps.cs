using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine.Networking;
using Unity.Collections;
using UnityEngine;
using UnityEngine.Experimental.Rendering;

public partial class Replay
{
    // 2D, little-endian KTX 1. Accept the original ASTC blocks and previously
    // exported RGBA8 chains. Never recreate lower levels from the top image.
    static readonly byte[] KtxIdentifier = {
        0xAB, 0x4B, 0x54, 0x58, 0x20, 0x31, 0x31, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A
    };

#if UNITY_WEBGL && !UNITY_EDITOR
    [System.Runtime.InteropServices.DllImport("__Internal")]
    static extern void ReplayTexturePath(int native);
#endif

    static bool CanSample(TextureFormat format, bool srgb) =>
        SystemInfo.SupportsTextureFormat(format) &&
        SystemInfo.IsFormatSupported(GraphicsFormatUtility.GetGraphicsFormat(format, srgb), FormatUsage.Sample);

    // The indexer combines only KTX chains with identical model dependencies.
    // Join their reads before the concurrency limit so at most three complete
    // responses are resident. The fragment is a local byte span, never an HTTP
    // range in the compressed object. No pack stays alive between outfits.
    readonly Dictionary<string, List<(string key,int offset,int size)>> mipRequests =
        new Dictionary<string, List<(string,int,int)>>();

    IEnumerator LoadMipmaps(string key,string url,bool setMap)
    {
#if UNITY_WEBGL && !UNITY_EDITOR
        if(published) {
            string resolved=ReplayResource(url);
            if(!String.IsNullOrEmpty(resolved))url=resolved;
        }
#endif
        int fragment=url.IndexOf('#'), offset=0, size=-1;
        if(fragment>=0) {
            var span=url.Substring(fragment+1).Split(',');
            if(span.Length!=2 || !int.TryParse(span[0],out offset) || !int.TryParse(span[1],out size)
                || offset<0 || size<64) yield break;
            url=url.Substring(0,fragment);
        }
        if(mipRequests.TryGetValue(url,out var batch)) {
            batch.Add((key,offset,size));
            while(mipRequests.ContainsKey(url))yield return null;
            yield break;
        }
        mipRequests[url]=batch=new List<(string,int,int)>{(key,offset,size)};
        ++queuedMipLoads;
        bool acquired=false;
        try {
            while(activeMipLoads>=3 && !(setMap && discardSet))yield return null;
            if(setMap && discardSet)yield break;
            --queuedMipLoads;
            ++activeMipLoads;
            acquired=true;
            using(var request=UnityWebRequest.Get(url)) {
                yield return SendAsset(request,false);
                if(request.result!=UnityWebRequest.Result.Success)yield break;
                var data=request.downloadHandler.nativeData;
                for(int i=0;i<batch.Count;++i){
                    if(i>0 && i%8==0)yield return null;
                    if(setMap && discardSet)yield break;
                    var part=batch[i];
                    var map=ActorMipmaps(data,part.offset,part.size<0?data.Length:part.size);
                    if(map)maps[part.key]=map;
                }
            }
        } finally {
            if(acquired)--activeMipLoads;
            else --queuedMipLoads;
            mipRequests.Remove(url);
        }
    }

    static Texture2D ActorMipmaps(NativeArray<byte>.ReadOnly data,int offset,int length)
    {
        if (!data.IsCreated || offset < 0 || length < 64 || offset > data.Length - length) return null;
        for (int i = 0; i < KtxIdentifier.Length; ++i)
            if (data[offset+i] != KtxIdentifier[i]) return null;

        int Field(int position) {
            int i = offset + position;
            return data[i] | data[i+1] << 8 | data[i+2] << 16 | data[i+3] << 24;
        }
        const int rgba = 0x1908, rgba8 = 0x8058, srgb8Alpha8 = 0x8C43;
        int format = Field(28), width = Field(36), height = Field(40), levels = Field(56);
        int block = 0;
        var gpu = TextureFormat.RGBA32;
        switch (format) {
            case 0x93B0: case 0x93D0: block=4; gpu=TextureFormat.ASTC_4x4; break;
            case 0x93B4: case 0x93D4: block=6; gpu=TextureFormat.ASTC_6x6; break;
            case 0x93BB: case 0x93DB: block=10; gpu=TextureFormat.ASTC_10x10; break;
            case rgba8: case srgb8Alpha8: break;
            default: return null;
        }
        bool compressed = block != 0, srgb = format == srgb8Alpha8 || format >= 0x93D0;
        if (Field(12) != 0x04030201 || Field(16) != (compressed ? 0 : 0x1401) || Field(20) != 1 ||
            Field(24) != (compressed ? 0 : rgba) || Field(32) != rgba ||
            Field(44) != 0 || Field(48) != 0 || Field(52) != 1 || Field(60) != 0)
            return null;

        int size = Mathf.Max(width, height);
        if (width <= 0 || height <= 0 || size > 8192 || size > SystemInfo.maxTextureSize)
            return null;
        int count = 0;
        for (; size > 0; size >>= 1) ++count;
        if (levels != count) return null;

        // Validate the complete chain before allocating or calling the decoder.
        int cursor = 64;
        for (int level = 0; level < levels; ++level) {
            int w = Mathf.Max(1, width >> level), h = Mathf.Max(1, height >> level);
            int bytes = compressed ? ((w+block-1)/block)*((h+block-1)/block)*16 : w*h*4;
            if (cursor > length - 4 || Field(cursor) != bytes || bytes > length - cursor - 4)
                return null;
            cursor += 4 + bytes;
        }
        if (cursor != length) return null;

        // The TextureFormat constructor keeps the original block layout
        // until Apply. Unity uses its built-in ARM decoder when the driver
        // has no ASTC sampler, with the same sRGB flag and authored mips.
#if UNITY_WEBGL && !UNITY_EDITOR
        if (compressed) ReplayTexturePath(CanSample(gpu, srgb) ? 1 : 0);
#endif
        var texture = new Texture2D(width, height, gpu, true, !srgb);
        cursor = 64;
        for (int level = 0; level < levels; ++level) {
            var target = texture.GetPixelData<byte>(level);
            int bytes = Field(cursor);
            cursor += 4;
            if (target.Length != bytes) { Destroy(texture); return null; }
            NativeArray<byte>.Copy(data, offset + cursor, target, 0, bytes);
            cursor += bytes;
        }
        texture.Apply(false, true);
        return texture;
    }
}
