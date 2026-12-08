import sys
import os; d=os.path.dirname(os.path.abspath(__file__))+'/'
h=open(d+'src/index.html').read()
parts={'/*CSS*/':open(d+'src/app.css').read(),'/*VENDOR_CORE*/':open(d+'vendor/vendor_core.js').read(),
 '/*VENDOR_OJP*/':open(d+'vendor/vendor_ojp.js').read(),'/*VENDOR_CHARLS*/':open(d+'vendor/vendor_charls.js').read(),
 '/*APP*/':open(d+'src/dict.js').read()+'\n'+open(d+'src/app.js').read()}
for k,v in parts.items():
    assert '</script' not in v.lower() or k=='/*CSS*/'
    h=h.replace(k,v,1)
import os; os.makedirs(d+'www',exist_ok=True)
open(d+'www/index.html','w').write(h); print(len(h))
