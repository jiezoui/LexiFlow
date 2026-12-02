"""Schedulers in ONE synthetic memory environment; not a human-learning trial.
The FSRS arm invokes the actual Java engine. No effect size is hard-coded.
"""
from __future__ import annotations
import argparse
import csv
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
from datetime import datetime, timezone
import numpy as np
from benchmark_common import ROOT, OUT, COLORS, plt, save_figure, sha256, write_json

NAMES = ['Fixed intervals', 'SM-2', 'LexiFlow Java FSRS']
CHINESE = ['固定间隔', 'SM-2', 'LexiFlow Java FSRS']

class JavaEngine:
    def __init__(self):
        cache = ROOT / '.deploy-cache' / 'benchmarks' / 'java'
        cache.mkdir(parents=True, exist_ok=True)
        run = subprocess.run([shutil.which('mvn'), '-o', '-DskipTests', 'compile'],
                             cwd=ROOT/'server', capture_output=True)
        (cache/'compile.log').write_bytes(run.stdout+run.stderr)
        if run.returncode: raise RuntimeError('Maven compilation failed; see compile.log')
        jars = sorted((Path.home()/'.m2/repository/org/slf4j/slf4j-api').glob('2.*/slf4j-api-*.jar'))
        if not jars: raise FileNotFoundError('Maven slf4j-api dependency is required')
        cp = os.pathsep.join([str(ROOT/'server/target/classes'), str(jars[-1])])
        subprocess.run([shutil.which('javac'), '-encoding', 'UTF-8', '-cp', cp,
                        '-d', str(cache), str(ROOT/'scripts/FsrsBenchmarkBridge.java')], check=True)
        self.log = (cache/'java_runtime.log').open('w',encoding='utf-8')
        self.process = subprocess.Popen([shutil.which('java'), '-cp', str(cache)+os.pathsep+cp,
            'FsrsBenchmarkBridge'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=self.log, text=True, encoding='utf-8')

    def batch(self, requests):
        if not requests: return np.empty((0,4))
        lines = [str(len(requests))] + [','.join(str(x) for x in row) for row in requests]
        self.process.stdin.write('\n'.join(lines)+'\n'); self.process.stdin.flush()
        rows=[]
        for _ in requests:
            line=self.process.stdout.readline()
            if not line: raise RuntimeError('Java bridge stopped')
            rows.append([float(x) for x in line.strip().split(',')])
        return np.array(rows)

    def close(self):
        self.process.stdin.close(); self.process.wait(timeout=20); self.log.close()

def environment(cards, days, seed):
    rng=np.random.default_rng(seed)
    return {'difficulty':rng.uniform(.1,.9,cards), 'decay':-rng.uniform(.3,.9,cards),
            'initial_s':rng.uniform(2,6,cards), 'review_u':rng.random((days,cards)),
            'probe_u':rng.random((days,cards)), 'intro':np.arange(cards)//math.ceil(cards/10)}

def simulate(kind, env, engine, scale=1., days=90):
    n=len(env['difficulty']); d=env['difficulty']; decay=env['decay']
    true_s=env['initial_s'].copy(); last=np.zeros(n); due=np.full(n,np.inf)
    fs=np.zeros(n); fd=np.zeros(n); state=np.zeros(n,dtype=int)
    interval=np.ones(n); ef=np.full(n,2.5); reps=np.zeros(n,dtype=int); step=np.zeros(n,dtype=int)
    fixed_delays=np.array([1,1,2,3,8,15,30],dtype=float)
    daily=[]; total=0; recalls=0; sq=0.; ll=0.; probes=0
    for day in range(days):
        new=np.flatnonzero(env['intro']==day); last[new]=day
        if kind==2 and len(new):
            r=engine.batch([(0.,0.,0,3,0.) for _ in new])
            fs[new],fd[new],state[new],interval[new]=r[:,0],r[:,1],r[:,2].astype(int),r[:,3]
        due[new]=day+np.maximum(1,np.ceil(interval[new]*scale))
        active=np.flatnonzero(env['intro']<=day); age=day-last[active]
        factor=np.power(.9,1/decay[active])-1
        truth=np.power(1+factor*age/true_s[active],decay[active])
        # Auxiliary forecast convention for non-probabilistic baseline schedulers.
        estimated_s=fs[active] if kind==2 else interval[active]
        prediction=np.power(1+(19/81)*age/np.maximum(.1,estimated_s),-.5)
        outcomes=(env['probe_u'][day,active]<truth).astype(float)
        clipped=np.clip(prediction,1e-6,1-1e-6)
        sq+=float(np.sum((prediction-outcomes)**2))
        ll+=float(np.sum(-outcomes*np.log(clipped)-(1-outcomes)*np.log1p(-clipped)))
        probes+=len(active)
        ids=np.flatnonzero((due<=day)&(env['intro']<day)); count=len(ids); successful=0
        if count:
            elapsed=day-last[ids]
            recall_p=np.power(1+(np.power(.9,1/decay[ids])-1)*elapsed/true_s[ids],decay[ids])
            ok=env['review_u'][day,ids]<recall_p
            successful=int(ok.sum()); recalls+=successful; total+=count
            quality=np.where(ok,np.where(recall_p>=.96,5,np.where(recall_p>=.8,4,3)),1)
            if kind==0:
                step[ids]=np.where(ok,np.minimum(step[ids]+1,len(fixed_delays)-1),0)
                interval[ids]=fixed_delays[step[ids]]
            elif kind==1:
                for k,cid in enumerate(ids):
                    q=int(quality[k])
                    if q>=3:
                        reps[cid]+=1
                        interval[cid]=1 if reps[cid]==1 else (6 if reps[cid]==2 else math.ceil(interval[cid]*ef[cid]))
                    else: reps[cid]=0; interval[cid]=1
                    ef[cid]=max(1.3,ef[cid]+.1-(5-q)*(.08+(5-q)*.02))
            else:
                grades=np.where(ok,np.where(quality==5,4,np.where(quality==4,3,2)),1)
                r=engine.batch([(fs[c],fd[c],int(state[c]),int(grades[k]),elapsed[k]) for k,c in enumerate(ids)])
                fs[ids],fd[ids],state[ids],interval[ids]=r[:,0],r[:,1],r[:,2].astype(int),r[:,3]
            # The same latent update law is applied to all three arms.
            gain=(1.5+5*(1-d[ids]))*(1+2*(1-recall_p))
            true_s[ids]=np.where(ok,true_s[ids]+gain,np.maximum(.2,true_s[ids]*(.45+.25*(1-d[ids]))))
            last[ids]=day; due[ids]=day+np.maximum(1,np.ceil(interval[ids]*scale))
        daily.append({'day':day+1,'active_cards':len(active),'reviews':count,
                      'population_retention':float(truth.mean()),
                      'review_recall_rate':successful/count if count else None})
    return {'algorithm':NAMES[kind],'interval_scale':scale,'total_reviews':total,'new_presentations':n,
            'avg_retention':float(np.mean([x['population_retention'] for x in daily])),
            'review_recall_rate':recalls/total,'rmse':math.sqrt(sq/probes),'logloss':ll/probes,
            'daily_probes':probes,'daily':daily}

def figures(result):
    runs=result['results']; matched=result['matched_retention_results']
    fig,ax=plt.subplots(figsize=(9,4.8))
    for i,r in enumerate(runs):
        ax.plot([x['day'] for x in r['daily']],[x['population_retention'] for x in r['daily']],
                label=CHINESE[i],color=COLORS[i],lw=2)
    ax.axhline(.9,color='#AA5555',ls='--',lw=1,label='90% 目标参考线')
    ax.set(xlabel='学习天数',ylabel='每日全部已学卡片的平均回忆概率',ylim=(0,1.02))
    ax.set_title('同一潜在记忆环境中的调度行为（1000 词，90 天仿真）')
    ax.legend(loc='lower left'); ax.grid(alpha=.15)
    fig.text(.1,-.01,'独立潜在状态、相同随机输入；曲线为模拟记忆概率，非真实学习者留存率。',fontsize=9)
    save_figure(fig,'fig1_fsrs_retention_curve')
    fig,axes=plt.subplots(1,2,figsize=(11,4.8))
    for ax,group,title in zip(axes,[runs,matched],['原始调度参数','独立种子校准至 90% 目标后的测试']):
        vals=[r['total_reviews'] for r in group]; bars=ax.bar(range(3),vals,color=COLORS,width=.62)
        for bar,r in zip(bars,group):
            ax.text(bar.get_x()+bar.get_width()/2,bar.get_height(),f"{r['total_reviews']:,}\n留存 {r['avg_retention']:.1%}",ha='center',va='bottom',fontsize=9)
        ax.set_xticks(range(3),['固定间隔','SM-2','LexiFlow']); ax.set_title(title)
        ax.set_ylabel('复习次数（不含首次学习）'); ax.set_ylim(0,max(vals)*1.27)
    fig.suptitle('复习负荷与留存率必须同时报告（仿真）',fontsize=13)
    fig.text(.1,-.01,'校准仅缩放复习间隔，改变原始策略；测试留存达到 90% 的方案才可作达标负荷比较。',fontsize=9)
    save_figure(fig,'fig2_fsrs_workload')
    fig,axes=plt.subplots(1,2,figsize=(9,4.5))
    for ax,key,title in zip(axes,['rmse','logloss'],['RMSE','LogLoss']):
        vals=[r[key] for r in runs]; ax.bar(range(3),vals,color=COLORS,width=.6)
        for i,v in enumerate(vals):ax.text(i,v,f'{v:.4f}',ha='center',va='bottom')
        ax.set_xticks(range(3),['固定间隔','SM-2','LexiFlow']);ax.set_title(title);ax.set_ylim(0,max(vals)*1.2)
    fig.suptitle('共同日历探针上的预测误差（仿真）',fontsize=13)
    fig.text(.08,-.01,'固定间隔与 SM-2 使用额外的“计划间隔=90%记忆时长”预测约定；非算法原生概率输出。',fontsize=8.5)
    save_figure(fig,'fig3_fsrs_error_metrics')

def main():
    parser=argparse.ArgumentParser(); parser.add_argument('--cards',type=int,default=1000)
    parser.add_argument('--days',type=int,default=90);parser.add_argument('--seed',type=int,default=42)
    args=parser.parse_args(); engine=JavaEngine()
    try:
        env=environment(args.cards,args.days,args.seed)
        runs=[simulate(k,env,engine,days=args.days) for k in range(3)]
        calibration=environment(args.cards,args.days,731); selected=[];calibration_results=[]
        for k in range(3):
            candidates=[]
            for scale in (.35,.5,.7,1.,1.2,1.5,2.,3.):
                trial=simulate(k,calibration,engine,scale,days=args.days)
                candidates.append({a:v for a,v in trial.items() if a!='daily'})
            passing=[x for x in candidates if x['avg_retention']>=.9]
            choice=min(passing,key=lambda x:x['total_reviews']) if passing else max(candidates,key=lambda x:x['avg_retention'])
            selected.append(choice['interval_scale']);calibration_results.append(candidates)
            print('calibration',NAMES[k],choice['interval_scale'],choice['avg_retention'],flush=True)
        matched=[simulate(k,env,engine,selected[k],days=args.days) for k in range(3)]
    finally:engine.close()
    for collection in (runs,matched):
        collection[2]['workload_reduction_vs_fixed']=1-collection[2]['total_reviews']/collection[0]['total_reviews']
        collection[2]['workload_reduction_vs_sm2']=1-collection[2]['total_reviews']/collection[1]['total_reviews']
    result={'kind':'controlled simulation, NOT empirical human learning efficacy',
            'created_utc':datetime.now(timezone.utc).isoformat(),'cards':args.cards,'days':args.days,
            'seed':args.seed,'calibration_seed':731,'target_retention':.9,
            'environment':{'difficulty':'Uniform(0.1,0.9)','decay':'-Uniform(0.3,0.9)',
             'initial_stability':'Uniform(2,6) days','retention':'(1+(0.9**(1/decay)-1)*t/S)**decay',
             'success_update':'S += (1.5+5*(1-D))*(1+2*(1-R))',
             'failure_update':'S = max(0.2, S*(0.45+0.25*(1-D)))',
             'introduction':'100 cards/day in first 10 days for default N=1000',
             'day_granularity':'ceil(interval * scale), at least 1 day; no intra-day reviews'},
            'prediction_protocol':'daily pre-review probes; shared uniforms; fixed/SM2 nominal interval used as 90% horizon; FSRS uses estimated stability',
            'limitations':['Latent memory law is a synthetic assumption, not fitted to users.',
             'Calibration changes original schedules by interval scaling.',
             'Daily discretization approximates project 10-minute relearning.',
             'Project-specific Java behavior; no upstream-equivalence claim.',
             'Lower review count does not establish benefit if achieved retention differs.'],
            'sources':{'java_sha256':sha256(ROOT/'server/src/main/java/com/lexiflow/modules/review/fsrs/FsrsEngine.java'),
                       'script_sha256':sha256(__file__)},'results':runs,
            'calibration_trials':calibration_results,'matched_retention_results':matched}
    write_json(OUT/'fsrs_benchmark_results.json',result)
    with (OUT/'fsrs_daily_results.csv').open('w',newline='',encoding='utf-8-sig') as f:
        writer=csv.DictWriter(f,fieldnames=['algorithm','day','active_cards','reviews','population_retention','review_recall_rate'])
        writer.writeheader()
        for r in runs:
            for day in r['daily']:writer.writerow({'algorithm':r['algorithm'],**day})
    figures(result)
    print(json.dumps([{k:v for k,v in r.items() if k!='daily'} for r in runs],indent=2),flush=True)

if __name__=='__main__':main()
