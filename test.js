const fs=require('fs'),assert=require('assert'),s=fs.readFileSync('app_main.js','utf8')
eval(s.slice(s.indexOf('var CONFIG ='),s.indexOf('if (typeof module'))+`
const cell=(row,col,type,lit=true)=>({cell:{row,col},solid:.95,p75:lit?128:45,lit,clickable:lit,type})
const plan=(cs,ex)=>new MiningStrategy().selectTargets(cs,0,6,1,ex)[0]
for(let type of ['chest','pickaxe','vein']){
let goal=cell(2,2,type,false),mid=cell(3,2,'dark',false),start=cell(4,2,'soil'),diagonal=cell(1,1,'soil')
assert.equal(plan([goal,mid,start,diagonal]).cell,start.cell)
assert(!plan([goal,mid,start,diagonal],{'4,2':true}))
let bright=cell(2,2,type==='vein'?'purple':type)
assert.equal(plan([bright,start]).cell,bright.cell)
}
console.log('Mining strategy tests passed')
`)
