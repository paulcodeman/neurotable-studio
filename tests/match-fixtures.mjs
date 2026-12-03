export const rows = ['X20','X21','Y34','Z98','P42','M65','T90','G94'].flatMap((code,i)=>[
  {left:'Телефон '+code+' 128 ГБ',right:code+' 128 ГБ смартфон',same:1,group:'group-'+i},
  {left:'Телефон '+code+' 128 ГБ',right:code+' 256 ГБ смартфон',same:0,group:'group-'+i},
  {left:'Фотоаппарат '+code+' 512 ГБ',right:code+' 512 ГБ камера',same:1,group:'group-'+i,leftSku:i+'-a',rightSku:i+'-a'},
  {left:'Фотоаппарат '+code+' 512 ГБ',right:code+' 1024 ГБ камера',same:0,group:'group-'+i},
]);
