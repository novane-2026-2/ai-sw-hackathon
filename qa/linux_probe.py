import os,sys,asyncio,subprocess,tempfile,time,secrets,uuid,urllib.request,urllib.error,json,socket
from pathlib import Path
sys.path.insert(0,os.getcwd())
base='http://127.0.0.1:11434'
model='qwen3.5:9b'
def http(url,data=None,key=None,timeout=10):
    h={'Content-Type':'application/json'}
    if key:h['Authorization']='Bearer '+key
    r=urllib.request.Request(url,headers=h,data=json.dumps(data).encode() if data else None)
    with urllib.request.urlopen(r,timeout=timeout) as response:return json.load(response),response.headers
def log(label,**data):
    print('CHECK',label,json.dumps(data,ensure_ascii=False),flush=True)
def err(e):
    if isinstance(e,urllib.error.HTTPError):
        try:return json.loads(e.read(900)).get('error','HTTP '+str(e.code))[:260]
        except Exception:return 'HTTP '+str(e.code)
    return type(e).__name__
log('ollama',**http(base+'/api/version')[0])
assert any(x['name']==model and x['size'] for x in http(base+'/api/tags')[0]['models'])
direct=False
for i in range(1):
    started=time.perf_counter()
    try:
        res,_=http(base+'/api/chat',dict(model=model,stream=False,think=False,keep_alive='10m',messages=[dict(role='user',content='Reply with the single word GHOST.')],options=dict(temperature=0,num_predict=12,num_ctx=2048)),timeout=135)
        response=res.get('message',{}).get('content','').strip()
        direct=bool(response and res.get('done') and res.get('eval_count',0))
        log('raw_local_inference',success=direct,match='GHOST' in response.upper(),completion_tokens=res.get('eval_count'),prompt_tokens=res.get('prompt_eval_count'),load_s=res.get('load_duration',0)/1e9,seconds=round(time.perf_counter()-started,3),reduced_context_retry=bool(i))
        if direct:break
    except Exception as ex:log('raw_inference_failure',error=err(ex),seconds=round(time.perf_counter()-started,2))
time.sleep(.5)
try:
    ps=http(base+'/api/ps')[0]
    log('runtime',models=[{k:m.get(k) for k in ('name','size','size_vram','context_length')} for m in ps.get('models',[])])
except Exception: pass
def probe():
    received=0
    token=secrets.token_hex(32)
    with tempfile.TemporaryDirectory() as folder:
        environment={k:v for k,v in os.environ.items() if not k.startswith(('GHOST_','GITHUB_','OPENAI_'))}
        environment.update(GHOST_API_TOKEN=token,GHOST_PORT='47918',GHOST_ENGINE='real',GHOST_ENABLE_REMOTE='0',GHOST_DATA_DIR=folder,GHOST_ONEWAY='1',GHOST_LLM_BASE_URL=base+'/v1',GHOST_LLM_MODEL=model)
        p=subprocess.Popen([sys.executable,'-m','tools.service'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,env=environment)
        try:
            url='http://127.0.0.1:'+str(int(p.stdout.readline()))
            for _ in range(80):
                try:
                    health,h=http(url+'/v1/health',key=token)
                    if health.get('ok'):break
                except OSError:pass
                time.sleep(.2)
            log('installed_service',oneway=h.get('X-Ghost-Oneway'),advisor=h.get('X-Ghost-Advisor'))
            assert h.get('X-Ghost-Oneway')=='1'
            restored=0
            for j,text in enumerate(['동아리 회비 관리할 엑셀 장부 만들어 줘','음식물 쓰레기 줄인 해외 성공 사례들 조사해줘','이 PPT 좀 줄여줘.','동아리 발표용 행사 소개 자료를 정리해줘.']):
                legacy=j==3
                req=dict(requestId=uuid.uuid4().hex,draftId=uuid.uuid4().hex,revision=1,text=text,platform='chatgpt',source='accessibility',context='',mode='review',remoteAllowed=legacy,choiceId=None,level=1)
                started=time.perf_counter()
                try:
                    res,_=http(url+('/v1/advise' if legacy else '/v1/analyze'),req,token,55)
                    usage=res['usage']
                    assert res['requestId']==req['requestId']
                    ok=usage.get('model')==('ollama' if legacy else 'ghost-oneway')
                    if not legacy:
                        received+=ok
                        restored+=1
                    log('legacy_probe' if legacy else 'pet_probe',idx=j,seconds=round(time.perf_counter()-started,3),status=res['status'],model=usage.get('model'),accepted=ok,measured=usage.get('basis')=='measured',counts=[usage.get('inputTokens'),usage.get('outputTokens')] if usage.get('basis')=='measured' else None)
                except Exception as ex:log('probe_error',idx=j,why=err(ex))
            assert restored==3
        finally:
            p.stdin.close()
            p.wait(timeout=12)
    return received
async def extended():
    from engine.ghost_ai import engine,oneway
    from engine.ghost_ai.demo import sample
    from server.ghost_api import prompt_advisor as pa
    d=dict(sample('동아리 회비 관리할 엑셀 장부 만들어 줘'),source='accessibility')
    b=await engine.analyze(d)
    plan=oneway.plan(d,b)
    assert plan is not None
    target=pa.Advisor('ollama',base+'/v1',model,'')
    started=time.perf_counter()
    try:
        reply=await pa._complete(target,d['text'],160,grounding=plan)
        if reply:
            raw,_,counts=reply
            accepted=oneway.accept(d,b,plan,raw,counts)
            log('extended_diagnostic_not_release',seconds=round(time.perf_counter()-started,3),accepted=bool(accepted),counts=counts,valid_object=isinstance(raw,dict))
        else: log('extended_diagnostic_empty',seconds=round(time.perf_counter()-started,3))
    except Exception as ex:log('extended_error',why=err(ex))
if direct:asyncio.run(extended())
accepted=probe()
log('functional',direct=direct,pet_accepted=accepted)
with open(os.environ['GITHUB_OUTPUT'],'a') as f:
    print('accepted='+str(accepted),file=f)
    print('direct='+str(int(direct)),file=f)
