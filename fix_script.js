const fs=require('fs');
const p='C:/Users/User/Документы/Проект по умолчанию/smolroll-site/script.js';
let s=fs.readFileSync(p,'utf8');
const old = `          (it.source?'<a class="btn btn-ghost" href="'+esc(it.source)+'" target="_blank" rel="noopener">'+esc(it.source?esc(it.source).slice(0,0):'Источник')+'</a>':'')+`;
let s2=s.replace(old,'');
fs.writeFileSync(p,s2,'utf8');
console.log(s===s2?'no change':'replaced');
