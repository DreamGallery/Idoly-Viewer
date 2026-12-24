Shader "Replay/StoryLayer" {
 Properties { _MainTex("Layer",2D)="white" {} }
 SubShader {
  Cull Off ZWrite Off ZTest Always
  CGINCLUDE
  #include "UnityCG.cginc"
  sampler2D _MainTex;
  float4 _Layout, _Rect, _Tint;
  float _Angle;
  float4 frag(v2f_img i) : SV_Target {
      float s=sin(_Angle),c=cos(_Angle);
      float2 p=i.uv-.5-_Layout.xy;
      float2 uv=mul(float2x2(c,s,-s,c),p)/_Layout.zw+.5;
      clip(min(uv,1-uv));
      return tex2D(_MainTex,_Rect.xy+uv*_Rect.zw)*_Tint;
  }
  ENDCG
  Pass {
   Blend SrcAlpha OneMinusSrcAlpha
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment frag
   ENDCG
  }
  Pass {
   Blend One One
   ColorMask RGB
   CGPROGRAM
   #pragma vertex flareVertex
   #pragma fragment flarePixel
   #pragma target 3.0
   float _InverseAspect, _LightTrack;
   sampler2D _Visibility;
   struct Sprite { float4 pos:SV_POSITION; float2 uv:TEXCOORD0; float brightness:TEXCOORD1; };
   // Rotate in square units. Rasterize only the sprite, not a complete
   // framebuffer for each of the flare's glints and ghosts.
   Sprite flareVertex(appdata_base v) {
       Sprite o;
       float2 visible=tex2Dlod(_Visibility,float4(_LightTrack,.5,0,0)).rg;
       o.brightness=visible.y;
       float2 p=v.vertex.xy*_Layout.zw*visible.x;
       float s=sin(_Angle), c=cos(_Angle);
       p=mul(float2x2(c,-s,s,c),p);
       p.x*=_InverseAspect;
       o.pos=float4((_Layout.xy+p)*2,0,1);
       o.uv=_Rect.xy+(v.vertex.xy+.5)*_Rect.zw;
       return o;
   }
   float4 flarePixel(Sprite i) : SV_Target {
       return tex2D(_MainTex,i.uv)*(_Tint*i.brightness);
   }
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert_img
   #pragma fragment visibility
   UNITY_DECLARE_DEPTH_TEXTURE(_SceneDepth);
   float4 _LightSamples[4], _LightRates[4];
   float4 visibility(v2f_img i) : SV_Target {
       int index=(int)(i.uv.x*4);
       float4 p=_LightSamples[index];
       float2 old=tex2D(_MainTex,i.uv).rg;
       float depth=LinearEyeDepth(SAMPLE_DEPTH_TEXTURE(_SceneDepth,p.xy));
       float lit=all(p.xy>=0) && all(p.xy<1) && p.z>0 && (p.w==0 || depth>=p.z-.1) ? 1 : 0;
       return float4(lerp(old,lit.xx,saturate(_LightRates[index].xy)),0,1);
   }
   ENDCG
  }
 }
}
