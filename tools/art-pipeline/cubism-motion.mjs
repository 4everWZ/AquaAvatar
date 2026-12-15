// The authored poses are discrete. Emit stepped curves so a lower playback
// rate cannot hold a double exposure between the two silhouette drawings.
export function studyMotion() {
  const fps = 30, end = 240;
  const eyes = [[0,1],[47,0],[51,1],[87,0],[91,1],[140,0],[144,1]];
  const finalBlink = [[228,0],[232,1]];
  const tracks = {
    ParamAngleX: [[0,0],[24,-10],[30,-20],[36,-30],[66,-20],[72,-10],[78,0],
      [110,10],[116,20],[122,30],[155,20],[161,10],[167,0]],
    ParamEyeBallX: [[0,0],[16,-1],[30,0],[58,1],[72,0],[102,1],[116,0],
      [147,-1],[161,0],[205,-1],[216,1],[224,0]],
    ParamEyeLOpen: [...eyes,[178,0],[198,1],...finalBlink],
    ParamEyeROpen: [...eyes,...finalBlink],
    ParamMouthOpenY: [[0,1],[70,0],[104,1],[140,0],[170,1]],
  };
  const Curves = Object.entries(tracks).map(([Id, points]) => {
    const Segments = [0,points[0][1]];
    for (const [time,value] of [...points.slice(1),[end,points.at(-1)[1]]]) {
      Segments.push(2,time/fps,value);
    }
    return {Target:'Parameter',Id,Segments};
  });
  const count = Curves.reduce((n,c)=>n+(c.Segments.length-2)/3,0);
  return {Version:3,Meta:{
    Duration:end/fps,Fps:fps,Loop:false,AreBeziersRestricted:true,FadeInTime:0,FadeOutTime:0,
    CurveCount:Curves.length,TotalSegmentCount:count,TotalPointCount:count+Curves.length,
    UserDataCount:0,TotalUserDataSize:0,
  },Curves,UserData:[]};
}
