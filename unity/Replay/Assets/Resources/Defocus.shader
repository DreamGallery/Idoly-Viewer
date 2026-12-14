Shader "Replay/Defocus" {
 Properties { _MainTex("Source",2D)="black" {} }
 SubShader {
  Cull Off ZTest Always ZWrite Off
  CGINCLUDE
  #include "UnityCG.cginc"
  sampler2D _MainTex, _Low, _Blur, _FocusMask;
  UNITY_DECLARE_DEPTH_TEXTURE(_SceneDepth);
  float4 _SampleStep, _FocusCurve;
  float4 focusMask(v2f_img i) : SV_Target {
      float depth=Linear01Depth(SAMPLE_DEPTH_TEXTURE(_SceneDepth,i.uv));
      float coc=saturate((depth-(_FocusCurve.w+_FocusCurve.z))*_FocusCurve.x);
      return coc.xxxx;
  }
  half4 reduceFocus(float2 uv,bool first) {
      float4 p=uv.xyxy+float4(_SampleStep.xy,-_SampleStep.xy);
      half4 a=tex2D(_MainTex,p.xy), b=tex2D(_MainTex,p.xw);
      half4 c=tex2D(_MainTex,p.zy), d=tex2D(_MainTex,p.zw);
      half3 sum=tex2D(_MainTex,uv).rgb+a.rgb+b.rgb+c.rgb+d.rgb;
      half4 coc=half4(a.a,b.a,c.a,d.a);
      if(first) coc=half4(tex2D(_FocusMask,p.xy).r,tex2D(_FocusMask,p.xw).r,
                          tex2D(_FocusMask,p.zy).r,tex2D(_FocusMask,p.zw).r);
      return half4(sum*.2,max(max(coc.x,coc.y),max(coc.z,coc.w)));
  }
  half4 downFirst(v2f_img i) : SV_Target { return reduceFocus(i.uv,true); }
  half4 downSecond(v2f_img i) : SV_Target { return reduceFocus(i.uv,false); }
  half4 weighted(v2f_img i) : SV_Target {
      float2 stepUV=_SampleStep.xy;
      half4 center=tex2D(_MainTex,i.uv);
      half4 a=tex2D(_MainTex,i.uv+stepUV), b=tex2D(_MainTex,i.uv-stepUV);
      half4 c=tex2D(_MainTex,i.uv+2*stepUV), d=tex2D(_MainTex,i.uv-2*stepUV);
      half4 weights=half4(a.a,b.a,c.a,d.a)*_SampleStep.zzww;
      half3 sum=center.rgb*center.a+a.rgb*weights.x+b.rgb*weights.y+c.rgb*weights.z+d.rgb*weights.w;
      half total=center.a+dot(weights,half4(1,1,1,1));
      return half4(sum/(total>.001?total:1),center.a);
  }
  half4 blendLevels(v2f_img i) : SV_Target {
      half3 med=tex2D(_MainTex,i.uv).rgb, low=tex2D(_Low,i.uv).rgb;
      half a=tex2D(_FocusMask,i.uv).r;
      return half4(lerp(med,low,a*a*a*a),1);
  }
  half4 resolveFocus(v2f_img i) : SV_Target {
      half4 src=tex2D(_MainTex,i.uv);
      return half4(lerp(src.rgb,tex2D(_Blur,i.uv).rgb,tex2D(_FocusMask,i.uv).r),src.a);
  }
  ENDCG
  Pass {
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert_img
   #pragma fragment focusMask
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert_img
   #pragma fragment downFirst
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert_img
   #pragma fragment downSecond
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert_img
   #pragma fragment weighted
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert_img
   #pragma fragment blendLevels
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert_img
   #pragma fragment resolveFocus
   ENDCG
  }
 }
}
