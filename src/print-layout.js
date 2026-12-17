function printLayout(landscape, margins={}){
  const width=landscape?297:210, height=landscape?210:297;
  const {top=10,bottom=10,left=10,right=10}=margins;
  if(![top,bottom,left,right].every(n=>Number.isInteger(n)&&n>=0&&n<=90))
    throw new Error('여백은 0~90mm 사이의 정수로 입력하세요.');
  return {left:left/width*100+'%',top:top/height*100+'%',
    width:(width-left-right)/width*100+'%',height:(height-top-bottom)/height*100+'%'};
}
if(typeof module!=='undefined')module.exports=printLayout;
