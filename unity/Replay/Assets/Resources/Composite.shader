Shader "Replay/Composite" {
 Properties { _MainTex("Source",2D)="black" {} }
 SubShader {
  Cull Off ZWrite Off ZTest Always
  CGINCLUDE
  #include "UnityCG.cginc"
  sampler2D _MainTex, _BloomTex;
  float4 _MainTex_TexelSize, _FlareSettings[4], _Color0[4], _Color1[4], _Fade, _Filter, _Adjust;
  float _FlareType[4], _FlareCount;
  float _Threshold, _Strength, _Radius, _Saturation, _ModelRadius;
  float4 _Tone, _Vignette, _EdgeTint;
  float4 _Grade, _SplitShadows, _SplitHighlights, _Highlights;
  static const float3 LumaWeights=float3(.2126729,.7151522,.0721750);
  float3 softTint(float3 c,float3 tint) {
      float3 amount=2*tint-1;
      return c+amount*lerp(c*(1-c),sqrt(c)-c,step(0,amount));
  }
  // Neutral response in linear RGB, normalised at white level 5.3.
  float3 displayNeutral(float3 rgb) {
      float3 x = clamp(rgb,0,435.18) * 1.31338;
      return 1.31338*((.2*x*x+.0696*x+.00544)/(.2*x*x+.29*x+.0816) - 1.0/15.0);
  }
  float3 corners(float2 uv,float radius) {
      float2 a=radius*_MainTex_TexelSize.xy;
      float2 b=float2(a.x,-a.y);
      return .25*(tex2D(_MainTex,uv-a).rgb+tex2D(_MainTex,uv+a).rgb+
                  tex2D(_MainTex,uv-b).rgb+tex2D(_MainTex,uv+b).rgb);
  }
  float4 prefilter(v2f_img i) : SV_Target {
      float3 c=min(corners(i.uv,1),65504);
      float p=max(c.r,max(c.g,c.b));
      return float4(c*max(0,p-_Threshold)/max(.0001,p),1);
  }
  float4 downsample(v2f_img i) : SV_Target { return float4(corners(i.uv,1),1); }
  float4 modelDownsample(v2f_img i) : SV_Target { return float4(corners(i.uv,_ModelRadius),1); }
  float4 upsample(v2f_img i) : SV_Target {
      return float4(corners(i.uv,_Radius)+tex2D(_BloomTex,i.uv).rgb,1);
  }
  float4 combine(v2f_img i) : SV_Target {
      float3 scene=tex2D(_MainTex,i.uv).rgb;
      float3 tint=0;
      [unroll] for(int k=0;k<4;k++) {
          if(k>=_FlareCount) break;
          float2 p=(i.uv-.5-_FlareSettings[k].xy)*_FlareSettings[k].zw;
          float kind=_FlareType[k];
          float d=saturate(kind==4?abs(p.y):kind==3?abs(p.x):kind==2?max(abs(p.x),abs(p.y)):length(p));
          tint+=(1-d)*lerp(_Color0[k].rgb,_Color1[k].rgb,d);
      }
      // The half-resolution sum has already passed through the upsample
      // filter. The final compositor reads it once with bilinear sampling.
      float3 bloom=tex2D(_BloomTex,i.uv).rgb;
      float3 c = scene+tint+bloom*_Strength;
      if (_Tone.x > .5) {
          float2 r=abs(i.uv-_Vignette.xy)*_Vignette.z;
          float edge=pow(saturate(1-dot(r,r)),_Vignette.w);
          c *= lerp(_EdgeTint.rgb,1,edge)*_Tone.y;
          // A contrast of zero is the identity. Use the log exposure pivot
          // from Unity's HDR LUT and combine the log/exp pair analytically.
          const float pivot = 1.29671702;
          float3 value=max(0,c)*5.555556+.047996;
          float3 adjusted=value*pow(value/pivot,_Tone.z);
          c=max(0,(adjusted-.047996)*.18);
          // Split toning blends in gamma space. The highlight wheel and
          // saturation that follow both operate in linear light.
          if (_Grade.z>.5) {
              float3 g=pow(c,1.0/2.2);
              float t=saturate(dot(saturate(g),LumaWeights)+_SplitShadows.w);
              g=softTint(g,lerp(.5,_SplitShadows.rgb,1-t));
              g=softTint(g,lerp(.5,_SplitHighlights.rgb,t));
              c=pow(max(0,g),2.2);
          }
          float h=smoothstep(_Grade.x,_Grade.y,dot(c,LumaWeights));
          c*=lerp(1,_Highlights.rgb,h);
      }
      else {
          c*=_Tone.y*_Filter.rgb*exp2(float3(.25*_Adjust.x,-.18*_Adjust.y,-.32*_Adjust.x));
          c=max(0,(c-.18)*(1+_Tone.z)+.18);
          float3 axis=float3(.57735027,.57735027,.57735027);
          c=c*cos(_Adjust.z)+cross(axis,c)*sin(_Adjust.z)+axis*dot(axis,c)*(1-cos(_Adjust.z));
      }
      float y = dot(c,LumaWeights);
      c=max(0,c+(c-y)*_Saturation);
      return float4(_Tone.x>.5 ? displayNeutral(c) : c,1);
  }
  // The player's mobile final pass estimates the tangent from diagonal
  // luma samples in linear light. Reject a long filter across an edge if
  // it would take luminance outside the local range.
  float luminanceAt(float2 uv) {
      return dot(saturate(tex2D(_MainTex,uv).rgb),float3(.2126729,.7151522,.0721750));
  }
  float4 unfiltered(v2f_img i) : SV_Target {
      float3 scene=saturate(tex2D(_MainTex,i.uv).rgb);
      return float4(lerp(scene,_Fade.rgb,_Fade.a),1);
  }
  float4 fxaa(v2f_img i) : SV_Target {
      float2 p=_MainTex_TexelSize.xy;
      float2 q=float2(p.x,-p.y);
      float a=luminanceAt(i.uv-p), b=luminanceAt(i.uv+q);
      float c=luminanceAt(i.uv-q), d=luminanceAt(i.uv+p), center=luminanceAt(i.uv);
      float2 edge=float2(c+d-a-b,a+c-b-d);
      float damp=max((a+b+c+d)/32,1.0/128);
      float2 span=p*clamp(edge/(min(abs(edge.x),abs(edge.y))+damp),-8,8);
      float3 inner=(saturate(tex2D(_MainTex,i.uv-span/6).rgb)
                   +saturate(tex2D(_MainTex,i.uv+span/6).rgb))*.5;
      float3 wide=inner*.5+(saturate(tex2D(_MainTex,i.uv-span*.5).rgb)
                            +saturate(tex2D(_MainTex,i.uv+span*.5).rgb))*.25;
      float y=dot(wide,float3(.2126729,.7151522,.0721750));
      float lo=min(center,min(min(a,b),min(c,d)));
      float hi=max(center,max(max(a,b),max(c,d)));
      float3 scene=y<lo||y>hi?inner:wide;
      return float4(lerp(scene,_Fade.rgb,_Fade.a),1);
  }
  ENDCG
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment prefilter
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment downsample
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment upsample
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment combine
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma target 3.0
   #pragma vertex vert_img
   #pragma fragment fxaa
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment unfiltered
   ENDCG
  }
  Pass {
   CGPROGRAM
   #pragma vertex vert_img
   #pragma fragment modelDownsample
   ENDCG
  }
 }
}
