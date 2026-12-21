export const first = {
  policy:'record',requestId:'sample-1',sourceId:'turn-1',topic:'Rust',expectedVersion:0,
  basis:'inference',attempt:'推测独立完成借用练习',assistance:'none',
  nextExercise:'解释可变借用'
}
export const corrected = {
  ...first,requestId:'sample-2',sourceId:'turn-2',expectedVersion:1,
  basis:'correction',attempt:'看了解析才做出来',assistance:'solution',
  nextExercise:'写一个借用字符串并返回长度的函数'
}
