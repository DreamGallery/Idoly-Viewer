using UnityEngine;
using UnityEngine.Animations;

public partial class Replay
{
    static void ConcertIK(Cast cast,float[] raw,float[] move,float[] ik)
    {
        if(ik?.Length!=45 || raw?.Length!=137 || move?.Length!=3 || cast.handler==null ||
           !cast.bones.TryGetValue("Move",out var marker) ||
           !cast.bones.TryGetValue("Reference",out var reference) ||
           !cast.bones.TryGetValue("Hips",out var hips))return;
        bool limbs=false;
        for(int j=9;j<45;j+=9)limbs|=ik[j+6]>=1e-5f || ik[j+7]>=1e-5f;
        if(!limbs && ik[6]==0 && ik[7]==0)return;

        if(!cast.animator) {
            cast.animator=cast.root.gameObject.AddComponent<Animator>();
            cast.animator.avatar=cast.avatar;
            cast.animator.cullingMode=AnimatorCullingMode.AlwaysAnimate;
            cast.animator.Rebind();
            cast.handler.SetHumanPose(ref cast.pose);
        }
        var root=marker.parent;
        float scale=cast.animator.humanScale;
        // The solo IKBody intervals only adjust center-of-mass height.
        // All supplied layouts are upright with unit scale.
        if(!limbs && ik[7]==0) {
            var p=cast.pose.bodyPosition;
            p.y=Mathf.LerpUnclamped(p.y,ik[1]/scale,ik[6]);
            cast.pose.bodyPosition=p;
            cast.handler.SetHumanPose(ref cast.pose);
            return;
        }
        var stream=new AnimationStream();
        if(!cast.animator.OpenAnimationStream(ref stream))return;
        try {
            if(!stream.isHumanStream)return;
            marker.localPosition=Vec(move);
            Vector3 delta=reference.position-marker.position;
            delta.y=0;
            hips.localPosition=new Vector3(0,hips.localPosition.y,0);
            cast.handler.GetHumanPose(ref cast.pose);

            var h=stream.AsHuman();
            var handles=muscleCache??=MuscleHandles();
            h.bodyLocalPosition=cast.pose.bodyPosition*scale;
            h.bodyLocalRotation=cast.pose.bodyRotation;
            for(int i=0;i<handles.Length;i++)h.SetMuscle(handles[i],cast.pose.muscles[i]);
            h.SetLookAtBodyWeight(0);
            h.SetLookAtHeadWeight(0);
            h.SetLookAtEyesWeight(0);
            var position=h.bodyPosition;
            position.y=Mathf.LerpUnclamped(position.y,root.TransformPoint(Vec(ik)).y,ik[6]);
            h.bodyPosition=position;
            if(ik[7]!=0)h.bodyRotation=Quaternion.SlerpUnclamped(h.bodyRotation,
                root.rotation*DriverRotation(Vec(ik,3),0),ik[7]);
            for(int i=0;i<4;i++) {
                int j=9*(i+1);
                var id=(AvatarIKGoal)i;
                h.SetGoalWeightPosition(id,0);
                h.SetGoalWeightRotation(id,0);
                float wp=ik[j+6],wr=ik[j+7];
                if(wp<1e-5f && wr<1e-5f)continue;
                var target=root.TransformPoint(Vec(ik,j));
                var rot=root.rotation*DriverRotation(Vec(ik,j+3),0);
                if(i<2) {
                    // A HumanPose reconstructed from muscles has no imported goal
                    // stream. Rebuild the source foot baseline from its seven raw
                    // channels. This conversion is inferred from the supplied poses.
                    var body=Rot(raw,10).normalized;
                    int goal=14+7*i;
                    var sole=(Vec(raw,7)+body*Vec(raw,goal))*scale;
                    var foot=body*Rot(raw,goal+3).normalized;
                    var height=i==0?h.leftFootHeight:h.rightFootHeight;
                    var ankle=root.TransformPoint(sole-foot*Vector3.right*height);
                    var ankleRotation=root.rotation*foot*Quaternion.LookRotation(Vector3.down,Vector3.left);
                    target=Vector3.LerpUnclamped(ankle,target,wp);
                    rot=Quaternion.SlerpUnclamped(ankleRotation,rot,wr);
                }
                h.SetGoalPosition(id,target+delta);
                h.SetGoalWeightPosition(id,wp);
                h.SetGoalRotation(id,rot);
                h.SetGoalWeightRotation(id,wr);
            }
            h.SolveIK();
            cast.pose.bodyPosition=h.bodyLocalPosition/scale;
            cast.pose.bodyRotation=h.bodyLocalRotation;
            for(int i=0;i<handles.Length;i++)cast.pose.muscles[i]=h.GetMuscle(handles[i]);
        } finally { cast.animator.CloseAnimationStream(ref stream); }
        cast.handler.SetHumanPose(ref cast.pose);
    }
}
