using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

public partial class Replay
{
    [Serializable] class ClothKey {
        public float time, value, inSlope, outSlope, inWeight, outWeight;
        public int weightedMode;

        public Keyframe Key() => new Keyframe(time,value,inSlope,outSlope,inWeight,outWeight) {
            weightedMode=(WeightedMode)weightedMode
        };
    }

    [Serializable] class UpperClothData {
        public string anchor, left, right, leftTip, rightTip, leftArm, rightArm;
        public bool useArmCorrection;
        public float weight, damping, stiffness, spring, average;
        public float[] low,high;
        public ClothKey[] upCurve,sideCurve;
    }

    // The costume's paired upper panels have a separate spring job. Work
    // in the actor's frame, so a layout change cannot pull the fabric.
    class UpperCloth {
        class Panel {
            public Transform joint, arm;
            public Quaternion rest, pose;
            public Vector3 offset, current, speed;
            public float sign;

            public Panel(Transform joint,Transform tip,Transform arm,float sign) {
                this.joint=joint;
                this.arm=arm;
                this.sign=sign;
                rest=pose=joint.localRotation;
                offset=tip.localPosition;
            }
        }

        readonly UpperClothData data;
        readonly Transform root, anchor;
        readonly Panel left,right;
        readonly AnimationCurve up,side;
        readonly float restore;

        public static UpperCloth Bind(Cast cast,UpperClothData d) {
            if(d==null || d.weight<=0 || d.low?.Length!=3 || d.high?.Length!=3)return null;
            var bones=cast.bones;
            if(!bones.TryGetValue(d.anchor,out var anchor) ||
               !bones.TryGetValue(d.left,out var a) || !bones.TryGetValue(d.right,out var b) ||
               !bones.TryGetValue(d.leftTip,out var at) || !bones.TryGetValue(d.rightTip,out var bt) ||
               at.parent!=a || bt.parent!=b || a.parent!=anchor || b.parent!=anchor ||
               at.localPosition.sqrMagnitude<1e-10f || bt.localPosition.sqrMagnitude<1e-10f)return null;
            bones.TryGetValue(d.leftArm??"",out var la);
            bones.TryGetValue(d.rightArm??"",out var ra);
            return new UpperCloth(d,cast.root,anchor,new Panel(a,at,la,1),new Panel(b,bt,ra,-1));
        }

        UpperCloth(UpperClothData d,Transform root,Transform anchor,Panel a,Panel b) {
            data=d;
            this.root=root;
            this.anchor=anchor;
            left=a;
            right=b;
            restore=(1-d.damping)*(1-d.damping);
            if(d.useArmCorrection && d.upCurve?.Length>0 && d.sideCurve?.Length>0) {
                up=new AnimationCurve(d.upCurve.Select(k=>k.Key()).ToArray());
                side=new AnimationCurve(d.sideCurve.Select(k=>k.Key()).ToArray());
            }
        }

        Quaternion Solve(Panel p,Quaternion basis,Quaternion bind,float remaining,bool warm,bool first) {
            var origin=root.InverseTransformPoint(p.joint.position);
            var rest=basis*bind;
            var offset=rest*p.offset;
            var axis=offset.normalized;
            var drive=Vector3.zero;
            if(up!=null && p.arm) {
                var elbow=anchor.InverseTransformPoint(p.arm.position).normalized;
                float arc=Mathf.Min(2.3f,Mathf.Acos(Mathf.Clamp(Vector3.Dot(elbow,axis),-1,1)));
                drive=rest*new Vector3(0,up.Evaluate(elbow.y),p.sign*side.Evaluate(arc));
            }

            if(first)p.current=origin+offset;
            if(warm)p.speed=Vector3.zero;
            var force=p.speed*data.spring+(origin+offset-p.current)*restore+
                      axis*data.stiffness+drive/remaining;
            p.speed=force*(40*SwingDt*Mathf.Min(1,remaining));
            var direction=p.current+p.speed-origin;
            p.current=origin+(direction.sqrMagnitude>1e-10f?direction.normalized:axis)*offset.magnitude;
            // Keep the constrained endpoint for the following tick. Angular
            // limits and the cross-panel blend affect only the rendered pose.
            var rotation=Quaternion.FromToRotation(axis,p.current-origin)*rest;
            var angles=(Quaternion.Inverse(rest)*rotation).eulerAngles;
            for(int i=0;i<3;i++)
                angles[i]=Mathf.Clamp(Mathf.DeltaAngle(0,angles[i]),data.low[i],data.high[i]);
            return Quaternion.Slerp(bind,bind*Quaternion.Euler(angles),data.weight);
        }

        public void Pose(int steps,bool reset) {
            if(steps>0) {
                var basis=Quaternion.Inverse(root.rotation)*anchor.rotation;
                for(int i=0;i<steps;i++) {
                    bool warm=reset && i==0;
                    var a=left.rest;
                    var b=right.rest;
                    // Both sides read the preceding pair before the next
                    // prewarm iteration, including its fractional last step.
                    bool first=warm;
                    for(float n=warm?AdvPrewarmCount*.5f:1;n>0;n--) {
                        var l=Solve(left,basis,a,n,warm,first);
                        var r=Solve(right,basis,b,n,warm,first);
                        a=Quaternion.Slerp(l,r,data.average);
                        b=Quaternion.Slerp(r,l,data.average);
                        first=false;
                    }
                    left.pose=a;
                    right.pose=b;
                }
            }
            left.joint.localRotation=left.pose;
            right.joint.localRotation=right.pose;
        }
    }
}
