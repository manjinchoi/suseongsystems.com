/* 자동화 설계 계산기 (웹 버전) — tools/apps/port_calc.py가 아티팩트 원본에서 만듭니다 */
{
const G=9.80665,PI=Math.PI;
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf=(x,d=1)=>Number.isFinite(x)?x.toLocaleString('ko-KR',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
const Nk=(n,d=1)=>`${nf(n,d)} N (${nf(n/G,d)} kgf)`;
const Tq=(t,d=3)=>Math.abs(t)>=10?`${nf(t,2)} N·m (${nf(t/G,2)} kgf·m)`:`${nf(t,d)} N·m (${nf(t*100/G,2)} kgf·cm)`;
const yrs=y=>y>1e6?'1,000,000 초과':nf(y,y>=100?0:1);
const sup=n=>String(n).replace(/[0-9-]/g,c=>'⁰¹²³⁴⁵⁶⁷⁸⁹'['0123456789'.indexOf(c)]||'⁻');
const sci=x=>{if(!(x>0)||!Number.isFinite(x))return '—';const e=Math.floor(Math.log10(x));return `${(x/10**e).toFixed(2)}×10${sup(e)}`;};
const up=(a,x)=>a.find(s=>s>=x-1e-9);
const isV=V=>V.dir==='v';
const LQ=V=>V.tgt==='lm'&&V.lay==='quad';
const BORES=[6,8,10,12,16,20,25,32,40,50,63,80,100,125,140,160,180,200,250,300];
const PADS=[2,4,6,8,10,13,16,20,25,32,40,50,63,80,100,125];
const MOTORS=[6,15,25,40,60,90,120,200,400,750,1500,2200,3700,5500];
const RATIOS=[3,3.6,5,6,7.5,9,10,12.5,15,18,20,25,30,36,50,60,75,90,100,120,150,180];

const BOLTS=[['M3',0.5,5.03],['M4',0.7,8.78],['M5',0.8,14.2],['M6',1,20.1],['M8',1.25,36.6],['M10',1.5,58],['M12',1.75,84.3],['M14',2,115],['M16',2,157],['M18',2.5,192],['M20',2.5,245],['M22',2.5,303],['M24',3,353]];
const BCLS=(c,d)=>c==='8.8'?(d<=16?{Rm:800,Rp:640,Sp:580}:{Rm:830,Rp:660,Sp:600}):c==='10.9'?{Rm:1040,Rp:940,Sp:830}:c==='12.9'?{Rm:1220,Rp:1100,Sp:970}:{Rm:700,Rp:450,Sp:450};
const MATS={ss:{n:'강 SS275',E:205,rho:7.85,sy:275},sus:{n:'SUS304',E:193,rho:7.93,sy:205},al:{n:'알루미늄 6063-T5',E:69,rho:2.70,sy:110},al6:{n:'알루미늄 6061-T6',E:69,rho:2.70,sy:245}};
const CTK=[['t','시간 직접'],['cyl','실린더'],['srv','서보 이동']];
const CTP={t:[['a','시간','s']],cyl:[['a','스트로크','mm'],['b','속도','mm/s'],['c','지연','s']],srv:[['a','거리','mm'],['b','최고 속도','mm/s'],['c','가감속도','m/s²']]};
const CT0=[{n:'투입 확인',k:'t',a:0.5,b:0,c:0,d:'p'},{n:'클램프',k:'cyl',a:80,b:150,c:0.1,d:'p'},{n:'위치결정 핀',k:'cyl',a:30,b:100,c:0.1,d:'w'},{n:'서보 이송',k:'srv',a:600,b:500,c:3,d:'a2'},{n:'로봇 작업',k:'t',a:12,b:0,c:0,d:'p'},{n:'서보 복귀',k:'srv',a:600,b:500,c:3,d:'p'},{n:'언클램프',k:'cyl',a:80,b:150,c:0.1,d:'w'},{n:'배출',k:'t',a:1.5,b:0,c:0,d:'a6'}];
const rowT=r=>{if(r.k==='cyl') return r.a/r.b+r.c;if(r.k==='srv'){const A=r.c*1000;return r.a>=r.b*r.b/A?r.a/r.b+r.b/A:2*Math.sqrt(r.a/A);}return r.a;};
const rowOk=r=>r.k==='cyl'?{a:r.a>0,b:r.b>0,c:r.c>=0}:r.k==='srv'?{a:r.a>0,b:r.b>0,c:r.c>0}:{a:r.a>=0};
const depOpts=i=>[['p','앞 동작 후'],['w','앞 동작과 동시'],...Array.from({length:Math.max(0,i-1)},(_,j)=>[[`a${j+1}`,`${j+1}번 후`],[`s${j+1}`,`${j+1}번과 동시`]]).flat()];
const depText=(d,i)=>{const o=depOpts(i).find(x=>x[0]===d);return o?o[1]:'앞 동작 후';};
const GROUPS=[['drv','구동',['cyl','servo','conv','spd','lift']],['mech','기구·강도',['life','beam','bolt','shock','robot']],['proc','공정·유틸',['ct','air','vac']]];
const MODS=[
{id:'cyl',grp:'drv',tab:'실린더',name:'공압 실린더 추력',fields:[
 {g:'실린더'},
 {k:'D',l:'보어 D',u:'mm',v:50,min:1,list:BORES},
 {k:'d',l:'로드 지름 d',u:'mm',v:20,min:0},
 {k:'P',l:'사용 압력 P',u:'MPa',v:0.5,min:0.01,max:1.6,h:'레귤레이터 설정값'},
 {g:'부하'},
 {k:'way',l:'작동 방향',opt:[['push','전진 (밀기)'],['pull','후진 (당기기)']],v:'push'},
 {k:'dir',l:'부하 종류',opt:[['v','수직 (들어올림)'],['h','수평 (마찰 부하)']],v:'v'},
 {k:'m',l:'부하 질량 m',u:'kg',v:30,min:0},
 {k:'mu',l:'마찰계수 μ',u:'',v:0.1,min:0,show:V=>V.dir==='h',h:'LM가이드 0.01 내외, 미끄럼 0.1~0.3 (추정)'},
 {k:'eta',l:'허용 부하율 η',u:'',v:0.5,min:0.05,max:1,h:'일반 기준(추정): 수직 0.5 이하, 수평 0.7 이하'}
],calc(V){
 if(V.d>=V.D) return {err:'로드 지름은 보어보다 작아야 합니다.'};
 const push=V.way==='push',F1=V.P*PI*V.D**2/4,F2=V.P*PI*(V.D**2-V.d**2)/4,F=push?F1:F2,A=F/V.P;
 const FL=isV(V)?V.m*G:V.mu*V.m*G,r=FL/F,Ar=FL/(V.P*V.eta);
 const Dr=push?Math.sqrt(4*Ar/PI):Math.sqrt(4*Ar/PI+V.d**2),Ds=up(BORES,Dr);
 const fl=[{l:'info',t:'추력은 이론값 (배관·패킹 저항 제외), 부하율로 여유를 둠'}];
 if(isV(V)&&V.eta>0.5) fl.push({l:'warn',t:'수직 부하에 부하율 0.5 초과: 속도 저하·응답 불안정 우려'});
 if(!isV(V)&&V.eta>0.7) fl.push({l:'warn',t:'수평 부하에 부하율 0.7 초과'});
 return {
  main:{l:`이론 추력 (${push?'전진':'후진'})`,v:nf(F,1),u:'N',s:`${nf(F/G,1)} kgf, 부하율 ${nf(V.eta*100,0)}% 적용 시 유효 추력 ${nf(F*V.eta,1)} N`},
  meters:[{l:'부하율',u:r/V.eta,t:`${nf(r*100,1)}% / 허용 ${nf(V.eta*100,0)}%`}],
  kv:[['전진 이론 추력',Nk(F1)],['후진 이론 추력',Nk(F2)],['부하 F_L',Nk(FL)],['필요 보어',`Ø${nf(Dr,1)} → 표준 ${Ds?'Ø'+Ds:'Ø300 초과'}`]],
  steps:[
   push?`A = π·D²/4 = π × ${V.D}² / 4 = ${nf(A,1)} mm²`:`A = π·(D² − d²)/4 = π × (${V.D}² − ${V.d}²) / 4 = ${nf(A,1)} mm²`,
   `F = P·A = ${V.P} MPa × ${nf(A,1)} mm² = ${nf(F,1)} N (${nf(F/G,1)} kgf)`,
   isV(V)?`F_L = m·g = ${V.m} kg × 9.807 m/s² = ${nf(FL,1)} N`:`F_L = μ·m·g = ${V.mu} × ${V.m} kg × 9.807 m/s² = ${nf(FL,1)} N`,
   `부하율 = F_L / F = ${nf(FL,1)} / ${nf(F,1)} = ${nf(r*100,1)}% (허용 ${nf(V.eta*100,0)}%)`,
   `필요 보어 = √(4·F_L / (π·P·η)${push?'':' + d²'}) = ${nf(Dr,1)} mm → 표준 ${Ds?'Ø'+Ds:'초과'}`
  ],
  flags:fl,
  safe:isV(V)?'수직 사용: 에어 차단·정전 시 낙하. 락업 밸브 또는 로크 실린더, 하강 속도 조절 확인':'로드 선단·지그 끼임부 가드, 필요 시 저압 복귀'
 };
}},
{id:'servo',grp:'drv',tab:'서보',name:'서보모터 선정',fields:[
 {g:'구동부'},
 {k:'mech',l:'구동 방식',opt:[['screw','볼스크류'],['belt','벨트·랙피니언']],v:'screw'},
 {k:'dir',l:'이송 방향',opt:[['h','수평'],['v','수직']],v:'h'},
 {k:'m',l:'이송 질량 m',u:'kg',v:20,min:0,h:'테이블·지그·워크 합계'},
 {k:'mu',l:'마찰계수 μ',u:'',v:0.01,min:0,show:V=>V.dir==='h',h:'LM가이드 0.01 내외 (실 저항 포함, 추정)'},
 {k:'Fx',l:'외력 (압입 등)',u:'N',v:0,min:0},
 {k:'Ph',l:'리드 Ph',u:'mm',v:10,min:0.1,show:V=>V.mech==='screw'},
 {k:'Ds',l:'스크류 축경',u:'mm',v:15,min:1,show:V=>V.mech==='screw'},
 {k:'Ls',l:'스크류 길이',u:'mm',v:500,min:1,show:V=>V.mech==='screw'},
 {k:'dr',l:'나사 골지름 d_r',u:'mm',v:12.5,min:0.1,show:V=>V.mech==='screw',h:'위험속도용, 카탈로그값 (예시)'},
 {k:'Lb',l:'지지 간 거리 L_b',u:'mm',v:500,min:1,show:V=>V.mech==='screw',h:'지지 베어링 간 거리, 모르면 스크류 길이'},
 {k:'sup',l:'지지 방식',opt:[['21.9','고정-고정 (λ 21.9)'],['15.1','고정-지지 (λ 15.1)'],['9.7','지지-지지 (λ 9.7)'],['3.4','고정-자유 (λ 3.4)']],v:'15.1',show:V=>V.mech==='screw'},
 {k:'DNl',l:'허용 DN값',u:'',v:70000,min:1000,show:V=>V.mech==='screw',h:'정밀(연삭) 70,000, 전조 50,000 내외, 형식별 확인'},
 {k:'Dp',l:'풀리·피니언 PCD',u:'mm',v:40,min:1,show:V=>V.mech==='belt'},
 {k:'Jp',l:'풀리 관성 합계',u:'kg·cm²',v:0.5,min:0,show:V=>V.mech==='belt',h:'구동·종동 풀리, 카탈로그값'},
 {k:'Tba',l:'벨트 허용 장력',u:'N',v:1000,min:1,show:V=>V.mech==='belt',h:'카탈로그값, 벨트 폭 반영 (예시)'},
 {k:'kti',l:'초기 장력 배율 k',u:'',v:0.6,min:0.1,show:V=>V.mech==='belt',h:'Ti = k × Te, 0.5 미만이면 이완측 처짐 (추정)'},
 {k:'Fra',l:'구동축 허용 레이디얼 하중',u:'N',v:245,min:1,show:V=>V.mech==='belt',h:'모터 직결은 모터, 감속기는 출력축 카탈로그값 (예시)'},
 {k:'Jc',l:'커플링 관성',u:'kg·cm²',v:0.05,min:0,h:'예시값'},
 {k:'i',l:'감속비',u:': 1',v:1,min:1,h:'모터 회전 : 부하축 회전'},
 {k:'eta',l:'기계 효율 η',u:'',v:0.9,min:0.1,max:1},
 {g:'운전 패턴'},
 {k:'S',l:'스트로크',u:'mm',v:300,min:0.1},
 {k:'vmax',l:'최고 속도',u:'mm/s',v:400,min:0.1},
 {k:'ta',l:'가감속 시간',u:'s',v:0.1,min:0.001},
 {k:'ts',l:'정지 시간',u:'s',v:0.5,min:0,h:'편도 이동 후 정지'},
 {g:'모터 (예시: 200W급 저관성, 카탈로그값으로 바꾸세요)'},
 {k:'JM',l:'로터 관성 J_M',u:'kg·cm²',v:0.22,min:0.0001},
 {k:'TR',l:'정격 토크',u:'N·m',v:0.64,min:0.001},
 {k:'TM',l:'최대 토크',u:'N·m',v:2.2,min:0.001},
 {k:'NR',l:'정격 회전수',u:'rpm',v:3000,min:1},
 {k:'Jr',l:'허용 관성비',u:'배',v:10,min:0.1,h:'기종·응답성에 따라 다름'}
],calc(V){
 const sc=V.mech==='screw',dpr=sc?V.Ph:PI*V.Dp,lead=sc?'Ph':'π·PCD';
 if(sc&&V.dr>=V.Ds) return {err:'나사 골지름은 축경보다 작아야 합니다.'};
 let tc=V.S/V.vmax-V.ta,vp=V.vmax,tri=false;
 if(tc<0){tri=true;tc=0;vp=V.S/V.ta;}
 const Nm=vp/dpr*60*V.i,Jlin=V.m*(dpr/1000/(2*PI))**2;
 const Jrot=sc?PI*7850*(V.Ls/1000)*(V.Ds/1000)**4/32:V.Jp*1e-4;
 const JL=(Jlin+Jrot)/V.i**2+V.Jc*1e-4,JM=V.JM*1e-4,ratio=JL/JM;
 const F=(isV(V)?V.m*G:V.mu*V.m*G)+V.Fx;
 const k=dpr/1000/(2*PI*V.eta*V.i),TL=F*k,w=2*PI*Nm/60,Ta=(JM+JL/V.eta)*w/V.ta;
 const T1=Ta+TL,T3=TL-Ta,Th=isV(V)?V.m*G*k:0,cyc=2*V.ta+tc+V.ts;
 const Tr=Math.sqrt((T1**2*V.ta+TL**2*tc+T3**2*V.ta+Th**2*V.ts)/cyc);
 const a=vp/1000/V.ta,F1=V.m*a+F,F3=Math.abs(F-V.m*a),l1=vp*V.ta/2,l2=vp*tc;
 const Fm=Math.cbrt((F1**3*l1+F**3*l2+F3**3*l1)/(2*l1+l2)),cpm=60/(2*cyc);
 const ns=vp/dpr*60,lam=sc?+V.sup:0,Nc=sc?lam*V.dr/V.Lb**2*1e7:0,DN=sc?V.Ds*ns:0;
 const Te=F1,Ti=sc?0:V.kti*Te,Tt=Ti+Te/2,Ts=Ti-Te/2,Rb=2*Ti;
 const fl=[{l:'info',t:isV(V)?'대칭 사다리꼴 구동, 정지 중 중력 토크 유지 (브레이크 미사용) 가정':'대칭 사다리꼴 구동, 정지 중 토크 0 가정'}];
 if(sc) fl.push({l:'info',t:'위험속도 식과 지지 방식 계수 λ는 THK 카탈로그 기준 (안전율 0.8 포함), DN값은 볼 중심경 ≈ 축경으로 근사'});
 if(!sc&&ratio>V.Jr) fl.push({l:'info',t:'벨트·랙피니언 직결은 관성비가 커지기 쉬움: 감속기를 넣고 감속비를 입력해 다시 확인'});
 if(!sc){fl.push({l:'info',t:'벨트 장력: 직선 이송 힘 기준 (풀리 관성 제외), 캐리지 위치에 따른 스팬 분담 차이는 대칭으로 근사, 감김각 180° 가정'});if(Ts<0) fl.push({l:'ng',t:`초기 장력 부족: 이완측 장력 ${nf(Ts,0)} N, k를 0.5 이상으로`});}
 if(tri) fl.push({l:'info',t:`스트로크가 짧아 삼각 구동: 실제 최고 속도 ${nf(vp,0)} mm/s`});
 if(Nm>V.NR) fl.push({l:'info',t:'정격 회전수 초과: 최고 회전수 이내인지, 고속 영역 토크 저하 확인'});
 const kv=[['부하 관성 J_L (모터축)',`${nf(JL*1e4,3)} kg·cm²`],['부하 토크 T_L',Tq(TL,4)],['가속 토크 T_a',Tq(Ta)],['모터 최고 회전수',`${nf(Nm,0)} rpm`],['사이클 (편도 + 정지)',`${nf(cyc,2)} s`]];
 if(sc) kv.push(['볼스크류 평균 축하중 Fm',`${nf(Fm,1)} N`]);
 else kv.push(['유효 장력 Te (가속 구간)',Nk(Te)],['초기 장력 Ti',Nk(Ti)],['긴장측 / 이완측 장력',`${nf(Tt,0)} / ${nf(Ts,0)} N`],['구동축 레이디얼 하중',Nk(Rb,0)]);
 return {
  main:{l:'필요 피크 토크 (가속 구간)',v:nf(T1,3),u:'N·m',s:`${nf(T1*100/G,2)} kgf·cm, 실효 ${nf(Tr,3)} N·m, ${nf(Nm,0)} rpm, 관성비 ${nf(ratio,1)}배`},
  meters:[
   {l:'관성비',u:ratio/V.Jr,t:`${nf(ratio,2)} / ${nf(V.Jr,0)}배`},
   {l:'피크 토크',u:T1/V.TM,t:`${nf(T1,3)} / ${nf(V.TM,2)} N·m`},
   {l:'실효 토크',u:Tr/V.TR,t:`${nf(Tr,3)} / ${nf(V.TR,2)} N·m`},
   {l:'회전수',u:Nm/V.NR,t:`${nf(Nm,0)} / ${nf(V.NR,0)} rpm`,soft:1},
   ...(sc?[{l:'위험속도',u:ns/Nc,t:`${nf(ns,0)} / ${nf(Nc,0)} rpm`},{l:'DN값',u:DN/V.DNl,t:`${nf(DN,0)} / ${nf(V.DNl,0)}`}]:[{l:'벨트 장력',u:Tt/V.Tba,t:`${nf(Tt,0)} / ${nf(V.Tba,0)} N`},{l:'축 하중',u:Rb/V.Fra,t:`${nf(Rb,0)} / ${nf(V.Fra,0)} N`}])],
  kv,
  steps:[
   tri?`삼각 구동: v = S / t_a = ${V.S} / ${V.ta} = ${nf(vp,0)} mm/s, t_c = 0`:`정속 시간 t_c = S/v − t_a = ${V.S}/${V.vmax} − ${V.ta} = ${nf(tc,3)} s`,
   `N = v / ${lead} × 60 × i = ${nf(vp,0)} / ${nf(dpr,2)} × 60 × ${V.i} = ${nf(Nm,0)} rpm`,
   `J_직선 = m·(${lead}/2π)² = ${V.m} × (${nf(dpr/1000,4)} / 2π)² = ${nf(Jlin*1e4,3)} kg·cm²`,
   sc?`J_스크류 = π·ρ·L·D⁴/32 = π × 7,850 × ${V.Ls/1000} × ${V.Ds/1000}⁴ / 32 = ${nf(Jrot*1e4,3)} kg·cm²`:`J_풀리 = ${V.Jp} kg·cm² (입력값)`,
   `J_L = (J_직선 + J_${sc?'스크류':'풀리'}) / i² + J_커플링 = ${nf(JL*1e4,3)} kg·cm², 관성비 = J_L / J_M = ${nf(ratio,2)}배`,
   `F = ${isV(V)?'m·g':'μ·m·g'} + 외력 = ${nf(F,2)} N, T_L = F·${lead} / (2π·η·i) = ${nf(TL,4)} N·m`,
   `T_a = (J_M + J_L/η)·ω / t_a = (${V.JM} + ${nf(JL*1e4,3)}/${V.eta}) × 10⁻⁴ × ${nf(w,1)} rad/s / ${V.ta} s = ${nf(Ta,3)} N·m`,
   `T_피크 = T_a + T_L = ${nf(T1,3)} N·m, T_감속 = T_L − T_a = ${nf(T3,3)} N·m, T_정지 = ${nf(Th,3)} N·m`,
   `T_rms = √((T_피크²·t_a + T_L²·t_c + T_감속²·t_a + T_정지²·t_s) / ${nf(cyc,2)} s) = ${nf(Tr,3)} N·m`,
   ...(sc?[`Fm = ∛((F₁³·l₁ + F₂³·l₂ + F₃³·l₃) / Σl) = ∛((${nf(F1,1)}³ × ${nf(l1,1)} + ${nf(F,1)}³ × ${nf(l2,1)} + ${nf(F3,1)}³ × ${nf(l1,1)}) / ${nf(2*l1+l2,1)}) = ${nf(Fm,1)} N`,
    `위험속도 N_c = λ·d_r / L_b² × 10⁷ = ${lam} × ${V.dr} / ${V.Lb}² × 10⁷ = ${nf(Nc,0)} rpm, 스크류 회전수 ${nf(ns,0)} rpm`,
    `DN = 볼 중심경 × 스크류 회전수 ≈ ${V.Ds} × ${nf(ns,0)} = ${nf(DN,0)} (허용 ${nf(V.DNl,0)})`]:[
    `Te = m·a + F = ${V.m} × ${nf(a,2)} + ${nf(F,2)} = ${nf(Te,1)} N (가속 구간 최대)`,
    `Ti = k × Te = ${V.kti} × ${nf(Te,1)} = ${nf(Ti,1)} N, 긴장측 = Ti + Te/2 = ${nf(Tt,1)} N, 이완측 = Ti − Te/2 = ${nf(Ts,1)} N`,
    `구동축 레이디얼 하중 ≈ 긴장측 + 이완측 = 2·Ti = ${nf(Rb,1)} N`])
  ],
  flags:fl,
  safe:isV(V)?(sc?'수직축: 전자 브레이크 부착 모터 필수. 정전·알람 시 브레이크 동작 타이밍과 낙하 방지 확인':'수직 벨트축: 벨트가 끊어지면 모터 브레이크로 낙하를 막지 못함. 카운터웨이트·레일 클램프 등 낙하 방지 기구 검토'):'충돌 방지: 소프트 리밋과 하드 리밋 센서 이중 설정',
  chart:{ta:V.ta,tc,ts:V.ts,N:Nm,T1,TL,T3,Th,Tr},
  xfer:sc?{l:'볼스크류 수명 계산으로 보내기',to:'life',v:{tgt:'screw',Fa:+Fm.toFixed(1),Ph:V.Ph,S:V.S,cpm:+cpm.toFixed(2)}}:null
 };
}},
{id:'life',grp:'mech',tab:'수명',name:'볼스크류·LM가이드 수명',fields:[
 {k:'tgt',l:'대상',opt:[['screw','볼스크류'],['lm','LM가이드']],v:'screw'},
 {g:'볼스크류',show:V=>V.tgt==='screw'},
 {k:'Ca',l:'기본 동정격하중 Ca',u:'kN',v:9,min:0.01,show:V=>V.tgt==='screw',h:'카탈로그값 (예시)'},
 {k:'Fa',l:'평균 축하중 Fm',u:'N',v:500,min:0.01,show:V=>V.tgt==='screw',h:'가감속 포함 3승 평균, 서보 탭에서 보내기 가능'},
 {k:'Ph',l:'리드 Ph',u:'mm',v:10,min:0.1,show:V=>V.tgt==='screw'},
 {k:'fws',l:'하중계수 fw',u:'',v:1.2,min:1,show:V=>V.tgt==='screw',h:'무충격 1.0~1.2, 보통 1.2~1.5, 충격 1.5~3.0'},
 {g:'LM가이드',show:V=>V.tgt==='lm'},
 {k:'C',l:'기본 동정격하중 C',u:'kN',v:11.4,min:0.01,show:V=>V.tgt==='lm',h:'카탈로그값 (예시)'},
 {k:'C0',l:'기본 정정격하중 C0',u:'kN',v:17,min:0.01,show:V=>V.tgt==='lm',h:'카탈로그값 (예시)'},
 {k:'kind',l:'전동체',opt:[['ball','볼'],['roller','롤러']],v:'ball',show:V=>V.tgt==='lm'},
 {k:'lay',l:'하중 계산',opt:[['quad','2레일 4블록 (모멘트)'],['uni','균등 분배']],v:'quad',show:V=>V.tgt==='lm'},
 {k:'mL',l:'총 하중 질량',u:'kg',v:200,min:0.01,show:V=>V.tgt==='lm',h:'테이블·지그·워크 합계'},
 {k:'nb',l:'블록 수',u:'개',v:4,min:1,show:V=>V.tgt==='lm'&&V.lay==='uni'},
 {k:'fc',l:'접촉계수 fC',opt:[['1','1.00 (블록 간격 충분)'],['0.81','0.81 (2개 밀착)'],['0.72','0.72 (3개 밀착)'],['0.66','0.66 (4개 밀착)']],v:'1',show:V=>V.tgt==='lm'},
 {k:'fwl',l:'하중계수 fW',u:'',v:1.2,min:1,show:V=>V.tgt==='lm',h:'무충격 저속 1.0~1.5, 중속 1.5~2.0, 고속·충격 2.0~3.5'},
 {k:'fs0',l:'필요 정적 안전계수',u:'',v:2,min:0.5,show:V=>V.tgt==='lm',h:'일반 산업기계 무충격 1.0~3.5, 진동·충격 2.0~5.0 (THK 기준)'},
 {g:'블록 배치와 하중 위치 (수평 설치)',show:LQ},
 {k:'l0',l:'블록 간격 l₀',u:'mm',v:150,min:1,show:LQ,h:'같은 레일 위 블록 중심 간 거리'},
 {k:'l1',l:'레일 간격 l₁',u:'mm',v:200,min:1,show:LQ},
 {k:'x0',l:'레일 방향 편심 x',u:'mm',v:50,min:0,show:LQ,h:'4블록 중심에서 하중 무게중심까지'},
 {k:'y0',l:'레일 직각 방향 편심 y',u:'mm',v:30,min:0,show:LQ,h:'구동축(볼스크류 등)은 레일 사이 중앙에 있다고 가정'},
 {k:'hg',l:'무게중심 높이 h',u:'mm',v:100,min:0,show:LQ,h:'구동력 작용선(볼스크류 축 등)에서 무게중심까지'},
 {k:'vL',l:'이송 속도',u:'mm/s',v:500,min:0.1,show:LQ},
 {k:'aL',l:'가감속도',u:'m/s²',v:5,min:0,show:LQ,h:'0이면 정지·등속 하중만'},
 {g:'운전 조건'},
 {k:'S',l:'스트로크',u:'mm',v:300,min:0.1},
 {k:'cpm',l:'왕복 횟수',u:'회/분',v:10,min:0.01},
 {k:'hpd',l:'가동 시간',u:'h/일',v:16,min:0.1,max:24},
 {k:'dpy',l:'가동 일수',u:'일/년',v:300,min:1,max:366},
 {k:'goal',l:'목표 수명',u:'년',v:5,min:0.1,h:'사내 기준으로 바꾸세요'}
],calc(V){
 const yh=V.hpd*V.dpy;let o;
 if(V.tgt==='screw'){
  const L=(V.Ca*1000/(V.fws*V.Fa))**3*1e6,n=2*V.S*V.cpm/V.Ph,Lh=L/(60*n),km=L*V.Ph/1e6,y=Lh/yh;
  o={y,l:'정격 수명 L10',s:`${nf(Lh,0)} h, 주행 거리 ${nf(km,0)} km`,
   kv:[['수명 회전수 L10',`${sci(L)} rev`],['평균 회전수',`${nf(n,0)} rpm`],['연간 가동 시간',`${nf(yh,0)} h`]],
   steps:[`L10 = (Ca / (fw·Fm))³ × 10⁶ = (${nf(V.Ca*1000,0)} / (${V.fws} × ${V.Fa}))³ × 10⁶ = ${sci(L)} rev`,
    `평균 회전수 n = 2·S·N / Ph = 2 × ${V.S} × ${V.cpm} / ${V.Ph} = ${nf(n,1)} rpm`,
    `Lh = L10 / (60·n) = ${nf(Lh,0)} h, 주행 거리 = L10 × Ph = ${nf(km,0)} km`,
    `수명 = Lh / (${V.hpd} h × ${V.dpy} 일) = ${yrs(y)} 년`],
   flags:[{l:'info',t:'Fm은 운전 중 하중의 3승 평균, 신뢰도 90% 정격 수명'}]};
 }else{
  const fc=+V.fc,ball=V.kind==='ball',e=ball?3:10/3,b=ball?50:100,ex=ball?'3':'10/3',iv=ball?'1/3':'3/10',W=V.mL*G;
  const fl=[{l:'info',t:'fH = fT = 1 (경도 HRC58 이상, 100 ℃ 이하) 가정'}];
  let Pm=0,Pk=0,kv,st;
  if(V.lay==='quad'){
   const ax=W*V.x0/(2*V.l0),ay=W*V.y0/(2*V.l1),Fi=V.mL*V.aL*V.hg/(2*V.l0),Ft=V.mL*V.aL*V.y0/(2*V.l0);
   const d0=V.aL>0?(V.vL/1000)**2/(2*V.aL)*1000:0,d=Math.min(d0,V.S/2);
   let cx=-Infinity,cn=Infinity,rev=false;
   for(const sx of [1,-1]) for(const sy of [1,-1]){
    const c=W/4+sx*ax+sy*ay,pa=c+sx*Fi,pb=c-sx*Fi,ea=Math.abs(pa)+Ft,eb=Math.abs(pb)+Ft;
    if(Math.min(c,pa,pb)<0) rev=true;
    cx=Math.max(cx,c);cn=Math.min(cn,c);
    Pm=Math.max(Pm,(((ea**e+eb**e)*d+Math.abs(c)**e*(V.S-2*d))/V.S)**(1/e));
    Pk=Math.max(Pk,ea,eb,Math.abs(c));
   }
   fl.push({l:'info',t:'수평 설치, 테이블 강체, 블록 하중 선형 분배 가정. 구동력 작용선은 4블록 중심을 지남'});
   if(Ft>0) fl.push({l:'info',t:'가감속 중 횡하중 Pt = m·a·y/(2l₀) 포함, 등가하중 PE = |PR| + |PT| (4방향 등하중형 기준)'});
   if(d0>V.S/2) fl.push({l:'info',t:'가속 거리가 스트로크 절반을 넘음: 삼각 속도 프로파일로 근사'});
   if(cn<0) fl.push({l:'warn',t:`정지 상태에서도 역방향(들림) 하중 ${nf(cn,0)} N: 무게중심이 블록 배치 밖. l₀·l₁ 확대 또는 역방향 정격 확인`});
   else if(rev) fl.push({l:'info',t:'가감속 중 일부 블록에 역방향(들림) 하중: 크기만 반영, 형식별 역방향 정격 확인'});
   kv=[['평균 하중 Pm (최대 블록)',Nk(Pm)],['순간 최대 하중 Pmax',Nk(Pk)],['정지 시 블록 하중 최대 / 최소',`${nf(cx,0)} / ${nf(cn,0)} N`]];
   st=[`W = m·g = ${V.mL} × 9.807 = ${nf(W,1)} N`,
    `정하중 P = W/4 ± W·x/(2l₀) ± W·y/(2l₁) = ${nf(W/4,1)} ± ${nf(ax,1)} ± ${nf(ay,1)} → 최대 ${nf(cx,1)} N, 최소 ${nf(cn,1)} N`,
    `가감속 관성 모멘트 분담 ±m·a·h/(2l₀) = ±${V.mL} × ${V.aL} × ${V.hg} / (2 × ${V.l0}) = ±${nf(Fi,1)} N, 횡하중 Pt = m·a·y/(2l₀) = ${nf(Ft,1)} N`,
    `가속 거리 d = v²/(2a) = ${nf(d,1)} mm → 편도 ${V.S} mm 중 가속 ${nf(d,1)}, 등속 ${nf(V.S-2*d,1)}, 감속 ${nf(d,1)} mm`,
    `블록별 평균 하중 Pm = (Σ Pᵢ^${ex}·Lᵢ / L)^(${iv}) → 최대 ${nf(Pm,1)} N, 순간 최대 Pmax = ${nf(Pk,1)} N`];
  }else{
   Pm=Pk=W/V.nb;
   fl.push({l:'info',t:'모멘트·편하중 미고려: 오버행 하중은 2레일 4블록 계산을 쓰거나 카탈로그 등가계수로 P를 산정'});
   kv=[['블록당 하중 P',Nk(Pm)],['C / P',nf(V.C*1000/Pm,1)]];
   st=[`P = m·g / n = ${V.mL} × 9.807 / ${V.nb} = ${nf(Pm,1)} N (균등 분배 가정)`];
  }
  const L=(fc/V.fwl*V.C*1000/Pm)**e*b,Lh=L*1e6/(2*V.S*V.cpm*60),y=Lh/yh,fs=fc*V.C0*1000/Pk;
  o={y,fs,l:'정격 수명',s:`${nf(Lh,0)} h, 주행 거리 ${nf(L,0)} km`,
   kv:[...kv,['정적 안전계수 fs',nf(fs,2)],['연간 가동 시간',`${nf(yh,0)} h`]],
   steps:[...st,
    `L = (fH·fT·fC / fW × C / Pm)^${ex} × ${b} km = (${fc} / ${V.fwl} × ${nf(V.C*1000,0)} / ${nf(Pm,1)})^${ex} × ${b} = ${nf(L,0)} km`,
    `Lh = L × 10⁶ / (2·ls·n₁·60) = ${nf(Lh,0)} h → 수명 = Lh / (${V.hpd} h × ${V.dpy} 일) = ${yrs(y)} 년`,
    `fs = fH·fT·fC·C0 / Pmax = ${fc} × ${nf(V.C0*1000,0)} / ${nf(Pk,1)} = ${nf(fs,2)} (필요 ${nf(V.fs0,1)} 이상)`],
   flags:fl};
 }
 return {main:{l:o.l,v:yrs(o.y),u:'년',s:o.s},meters:[{l:'목표 대비',u:V.goal/o.y,t:`목표 ${nf(V.goal,1)} / 수명 ${yrs(o.y)}년`},...(o.fs?[{l:'정적 안전계수',u:V.fs0/o.fs,t:`${nf(o.fs,2)} / 필요 ${nf(V.fs0,1)}`}]:[])],kv:o.kv,steps:o.steps,flags:o.flags};
}},
{id:'vac',grp:'proc',tab:'진공패드',name:'진공패드 흡착력',fields:[
 {g:'패드'},
 {k:'dp',l:'패드 지름',u:'mm',v:20,min:1,list:PADS},
 {k:'n',l:'패드 수',u:'개',v:4,min:1},
 {k:'P',l:'진공도',u:'−kPa',v:60,min:1,max:101,h:'진공 스위치 실측값 기준'},
 {g:'워크'},
 {k:'m',l:'워크 질량',u:'kg',v:1.5,min:0},
 {k:'dir',l:'흡착 방향',opt:[['h','수평 흡착 (윗면을 잡고 들기)'],['v','수직 흡착 (옆면을 잡기)']],v:'h'},
 {k:'a',l:'이송 가속도',u:'m/s²',v:0,min:0,h:'고속 이송 시 입력'},
 {k:'t',l:'안전율 t',u:'',v:4,min:1,h:'SMC 선정 기준: 수평 4 이상, 수직 8 이상'}
],calc(V){
 const S=PI*V.dp**2/4/100,F1=V.P*S*0.1,Ft=F1*V.n,Fa=Ft/V.t,W=V.m*(G+V.a),mx=Fa/(G+V.a),tr=isV(V)?8:4;
 const dr=Math.sqrt(4*(W*V.t/(V.P*0.1*V.n))/PI)*10,ds=up(PADS,dr);
 const fl=[{l:'info',t:'패드 변형·워크 휨·표면 누설 미고려, 다공질 워크는 진공도가 떨어짐'}];
 if(V.t<tr) fl.push({l:'ng',t:`안전율 ${V.t}: ${isV(V)?'수직':'수평'} 흡착은 ${tr} 이상 필요`});
 return {
  main:{l:'들 수 있는 질량 (안전율 반영)',v:nf(mx,2),u:'kg',s:`허용 흡착력 ${nf(Fa,1)} N = 이론 ${nf(Ft,1)} N ÷ 안전율 ${V.t}`},
  meters:[{l:'흡착 여유',u:W/Fa,t:`${nf(W,1)} / ${nf(Fa,1)} N`}],
  kv:[['패드 1개 이론 흡착력',Nk(F1)],['이론 흡착력 합계',Nk(Ft)],['필요 하중 W',Nk(W)],['필요 패드 지름',`Ø${nf(dr,1)} → 표준 ${ds?'Ø'+ds:'Ø125 초과'}`]],
  steps:[`S = π·d²/4 = π × ${V.dp}² / 4 = ${nf(S*100,1)} mm² (${nf(S,3)} cm²)`,
   `F = P·S·0.1·n = ${V.P} kPa × ${nf(S,3)} cm² × 0.1 × ${V.n} = ${nf(Ft,1)} N`,
   `허용 흡착력 = F / t = ${nf(Ft,1)} / ${V.t} = ${nf(Fa,1)} N`,
   `W = m·(g + a) = ${V.m} × (9.807 + ${V.a}) = ${nf(W,1)} N → ${W<=Fa?'허용 이내':'허용 초과'}`],
  flags:fl,
  safe:'정전·에어 차단 시 진공이 빠져 낙하. 진공 유지형 이젝터·체크밸브 검토, 이송 경로 아래 출입 금지'
 };
}},
{id:'conv',grp:'drv',tab:'컨베이어',name:'벨트 컨베이어 모터 용량',fields:[
 {g:'반송 조건'},
 {k:'m1',l:'운반물 총질량',u:'kg',v:100,min:0,h:'벨트 위 동시 적재 최대'},
 {k:'m2',l:'벨트·회전부 질량',u:'kg',v:20,min:0},
 {k:'mu',l:'마찰계수 μ',u:'',v:0.3,min:0,h:'슬라이더 베드 0.3~0.5, 롤러 베드 0.05 내외 (추정)'},
 {k:'th',l:'경사각',u:'°',v:0,min:0,max:45},
 {k:'v',l:'벨트 속도',u:'m/min',v:20,min:0.1},
 {k:'D',l:'구동 풀리 지름',u:'mm',v:100,min:1},
 {g:'구동부'},
 {k:'eta',l:'감속기 효율 η',u:'',v:0.8,min:0.1,max:1,h:'평행축 0.8~0.9, 웜 0.5~0.8 (예)'},
 {k:'Nm',l:'모터 회전수',u:'rpm',v:1700,min:1,h:'4극 60 Hz 유도전동기 (예)'},
 {k:'sf',l:'안전율',u:'',v:1.5,min:1,h:'기동·편적재 고려 1.5~2'},
 {k:'Ps',l:'선정 모터',u:'W',v:400,min:1,list:MOTORS},
 {g:'벨트 장력'},
 {k:'wr',l:'구동 풀리 감김각 θ',u:'°',v:180,min:30,max:270},
 {k:'mud',l:'벨트-풀리 마찰계수',u:'',v:0.3,min:0.05,max:1,h:'무래깅 0.2~0.25, 고무 래깅 0.3~0.35 (건조, 추정)'},
 {k:'bw',l:'벨트 폭',u:'mm',v:300,min:1},
 {k:'tw',l:'폭당 허용 장력',u:'N/mm',v:10,min:0.1,h:'벨트 카탈로그값 (예시)'}
],calc(V){
 const th=V.th*PI/180,F=V.mu*(V.m1+V.m2)*G*Math.cos(th)+V.m1*G*Math.sin(th),vs=V.v/60;
 const Pr=F*vs/V.eta*V.sf,Np=V.v/(PI*V.D/1000),ir=V.Nm/Np;
 const is=RATIOS.reduce((a,b)=>Math.abs(b-ir)<Math.abs(a-ir)?b:a),vr=V.Nm/is*PI*V.D/1000;
 const Tp=F*V.D/2000,Tm=Tp/(ir*V.eta)*V.sf,Pc=up(MOTORS,Pr);
 const Te=F*V.sf,wr=V.wr*PI/180,eu=Math.exp(V.mud*wr),T2=Te/(eu-1),T1=Te+T2,T0=(T1+T2)/2,Rs=Math.sqrt(T1**2+T2**2-2*T1*T2*Math.cos(wr)),Tal=V.bw*V.tw;
 const fl=[{l:'info',t:'기동 가속 토크는 안전율로 반영 (추정), 인버터 사용 시 가감속 시간 확보'},{l:'info',t:'T₂는 미끄럼이 나지 않는 최소 이완측 장력, 테이크업은 T₀ 이상으로 설정 (2풀리 컨베이어 근사)'}];
 if(V.th>0) fl.push({l:'warn',t:'경사 반송: 정지·정전 시 역주행. 브레이크 모터 또는 역전 방지 기구 필요'});
 return {
  main:{l:'필요 모터 동력 (안전율 반영)',v:nf(Pr,0),u:'W',s:`추천 표준 용량 ${Pc?nf(Pc,0)+' W':'5.5 kW 초과'}, 필요 감속비 1/${nf(ir,1)}`},
  meters:[{l:'선정 모터',u:Pr/V.Ps,t:`${nf(Pr,0)} / ${nf(V.Ps,0)} W`},{l:'벨트 장력',u:T1/Tal,t:`${nf(T1,0)} / ${nf(Tal,0)} N`}],
  kv:[['반송 저항 F',Nk(F)],['풀리 회전수',`${nf(Np,1)} rpm`],['감속비',`1/${nf(ir,1)} → 표준(예) 1/${is}, ${nf(vr,1)} m/min`],['풀리 축 토크',Tq(Tp,2)],['모터 축 토크 (안전율 반영)',Tq(Tm,3)],
   ['유효 장력 Te (안전율 반영)',Nk(Te)],['긴장측 T₁ / 이완측 T₂',`${nf(T1,0)} / ${nf(T2,0)} N`],['초기 장력 T₀ (근사)',Nk(T0,0)],['구동 풀리 축하중',Nk(Rs,0)]],
  steps:[`F = μ·(m₁ + m₂)·g·cosθ + m₁·g·sinθ = ${V.mu} × ${nf(V.m1+V.m2,1)} × 9.807 × cos ${V.th}° + ${V.m1} × 9.807 × sin ${V.th}° = ${nf(F,1)} N`,
   `P = F·v / η × 안전율 = ${nf(F,1)} N × ${nf(vs,3)} m/s / ${V.eta} × ${V.sf} = ${nf(Pr,1)} W`,
   `풀리 회전수 = v / (π·D) = ${V.v} / (π × ${V.D/1000}) = ${nf(Np,1)} rpm`,
   `감속비 = ${V.Nm} / ${nf(Np,1)} = ${nf(ir,1)} → 표준(예) 1/${is}, 실제 속도 ${nf(vr,1)} m/min`,
   `풀리 토크 = F·D/2 = ${nf(F,1)} × ${V.D/2000} m = ${nf(Tp,2)} N·m`,
   `모터 토크 = 풀리 토크 / (i·η) × 안전율 = ${nf(Tm,3)} N·m`,
   `Te = F × 안전율 = ${nf(F,1)} × ${V.sf} = ${nf(Te,1)} N (기동 기준)`,
   `e^(μθ) = e^(${V.mud} × ${nf(wr,3)} rad) = ${nf(eu,3)}, C1 = T₁/Te = e^(μθ)/(e^(μθ) − 1) = ${nf(eu/(eu-1),2)}`,
   `T₂ = Te / (e^(μθ) − 1) = ${nf(T2,1)} N, T₁ = Te + T₂ = ${nf(T1,1)} N`,
   `T₀ ≈ (T₁ + T₂)/2 = ${nf(T0,1)} N, 축하중 R = √(T₁² + T₂² − 2·T₁·T₂·cosθ) = ${nf(Rs,1)} N`,
   `허용 장력 = 벨트 폭 × 폭당 허용 = ${V.bw} × ${V.tw} = ${nf(Tal,0)} N → T₁ ${T1<=Tal?'허용 이내':'허용 초과'}`],
  flags:fl,
  safe:'풀리·벨트 말림(끼임)부 가드, 비상정지(풀코드) 스위치 위치 확인'
 };
}},
{id:'spd',grp:'drv',tab:'반송 속도',name:'반송 속도·인버터 주파수',fields:[
 {g:'목표'},
 {k:'mode',l:'반송 방식',opt:[['cont','연속 반송'],['idx','간헐 이송 (인덱스)']],v:'cont'},
 {k:'ct',l:'목표 C/T',u:'s',v:12,min:0.1,h:'제품 1개당 사이클 타임'},
 {k:'p',l:'제품 피치 p',u:'mm',v:600,min:1,h:'연속: 제품 간격, 간헐: 1회 이송 거리'},
 {k:'tp',l:'정지 시간 (공정)',u:'s',v:8,min:0,show:V=>V.mode==='idx',h:'이송 외 작업 시간'},
 {k:'ta',l:'가감속 시간 (각각)',u:'s',v:0.5,min:0,show:V=>V.mode==='idx'},
 {g:'구동부'},
 {k:'D',l:'구동 롤러·스프로킷 지름',u:'mm',v:100,min:1,h:'체인·벨트는 피치원 지름'},
 {k:'i',l:'감속비 i',u:'',v:30,min:1,list:RATIOS,h:'1/i 감속'},
 {k:'Nm',l:'모터 정격 회전수 (60 Hz)',u:'rpm',v:1700,min:1,h:'4극 유도전동기 (예)'},
 {k:'fmax',l:'인버터 사용 상한',u:'Hz',v:60,min:1,max:400,h:'정토크 영역 60 Hz (일반, 추정)'},
 {g:'생산'},
 {k:'hr',l:'일 가동 시간',u:'h',v:16,min:0.1,max:24},
 {k:'oee',l:'가동률',u:'%',v:85,min:1,max:100,h:'정지·불량 손실 반영 (추정값 입력)'}
],calc(V){
 const idx=V.mode==='idx';let vr,tm=0,tri=false;
 if(idx){tm=V.ct-V.tp;if(tm<=0) return {err:'정지 시간이 C/T 이상입니다. 이송할 시간이 없습니다.'};
  if(2*V.ta>=tm){tri=true;vr=2*V.p/tm;}else vr=V.p/(tm-V.ta);}
 else vr=V.p/V.ct;
 const v60=PI*V.D*V.Nm/(60*V.i),f=60*vr/v60,ir=V.i*50/f,is=RATIOS.reduce((a,b)=>Math.abs(b-ir)<Math.abs(a-ir)?b:a),oor=ir>RATIOS[RATIOS.length-1]*1.15||ir<RATIOS[0]/1.15,isT=oor?`표준 범위(1/${RATIOS[0]}~1/${RATIOS[RATIOS.length-1]}) 밖: 2단 감속·롤러 지름 변경 검토`:`표준(예) 1/${is}`;
 const acc=idx?(tri?vr/(tm/2):(V.ta>0?vr/V.ta:Infinity)):0,uph=3600/V.ct,day=V.hr*3600*V.oee/100/V.ct;
 const fl=[{l:'info',t:'실제 속도는 모터 슬립·부하에 따라 수 % 달라짐 (추정), 시운전 때 실측 보정'}];
 if(f<10) fl.push({l:'warn',t:'10 Hz 미만 저속 운전: 토크·냉각 부족 우려 (추정). 감속비를 키워 주파수를 올리세요'});
 else if(f<20) fl.push({l:'info',t:'20 Hz 미만 연속 운전: 자냉 모터 냉각 저하 (추정), 모터·인버터 사양 확인'});
 if(tri) fl.push({l:'warn',t:`가감속 ${V.ta} s로는 이송 시간이 모자라 삼각 속도가 됩니다 (실제 가감속 ${nf(tm/2,2)} s)`});
 if(idx) fl.push({l:'info',t:'간헐 이송: 인버터 감속 정지만으로는 정지 위치가 흩어짐. 스토퍼·위치 센서 병용'});
 return {
  main:{l:'필요 반송 속도',v:nf(vr*0.06,2),u:'m/min',s:`인버터 ${nf(f,1)} Hz (60 Hz에서 ${nf(v60*0.06,2)} m/min), 시간당 ${nf(uph,0)}개`},
  meters:[{l:'인버터 주파수',u:f/V.fmax,t:`${nf(f,1)} / ${nf(V.fmax,0)} Hz`}],
  kv:[['필요 속도',`${nf(vr,1)} mm/s = ${nf(vr*0.06,2)} m/min`],['60 Hz 기준 속도',`${nf(v60,1)} mm/s = ${nf(v60*0.06,2)} m/min`],['필요 주파수',`${nf(f,1)} Hz`],
   ['50 Hz에서 이 속도가 나는 감속비',`1/${nf(ir,1)} → ${isT}`],
   ...(idx?[['이송 시간 / 정지 시간',`${nf(tm,2)} / ${nf(V.tp,2)} s`],['이송 가속도',Number.isFinite(acc)?`${nf(acc/1000,2)} m/s² (${nf(acc/1000/G,3)} G)`:'가감속 시간 0']]:[]),
   ['시간당 생산',`${nf(uph,1)} 개/h`],['일 생산 (가동률 반영)',`${nf(day,0)} 개/일`]],
  steps:[
   ...(idx?[`이송 시간 t = C/T − 정지 = ${V.ct} − ${V.tp} = ${nf(tm,2)} s`,
     tri?`삼각 속도: v = 2·p / t = 2 × ${V.p} / ${nf(tm,2)} = ${nf(vr,1)} mm/s`:`사다리꼴: p = v·(t − ta) → v = ${V.p} / (${nf(tm,2)} − ${V.ta}) = ${nf(vr,1)} mm/s`]
    :[`v = p / C/T = ${V.p} / ${V.ct} = ${nf(vr,1)} mm/s = ${nf(vr*0.06,2)} m/min`]),
   `60 Hz 속도 v₆₀ = π·D·(N/i) / 60 = π × ${V.D} × (${V.Nm} / ${V.i}) / 60 = ${nf(v60,1)} mm/s`,
   `f = 60 Hz × v / v₆₀ = 60 × ${nf(vr,1)} / ${nf(v60,1)} = ${nf(f,1)} Hz`,
   `50 Hz 운전 감속비 = i × 50 / f = ${V.i} × 50 / ${nf(f,1)} = ${nf(ir,1)} → ${isT} (60 Hz까지 20% 증속 여유)`,
   `UPH = 3600 / C/T = ${nf(uph,1)} 개/h, 일 생산 = ${V.hr} h × 3600 × ${V.oee}% / ${V.ct} s = ${nf(day,0)} 개`],
  flags:fl,
  safe:'롤러·체인 물림점(끼임) 가드와 비상정지, 인버터 감속 정지 중 관성 이동 거리 확인'
 };
}},
{id:'ct',grp:'proc',tab:'C/T',name:'설비 C/T·타임 차트',fields:[
 {g:'동작 순서'},
 {k:'rows',t:'rows',v:JSON.stringify(CT0)},
 {g:'생산 조건'},
 {k:'need',l:'일 생산 목표',u:'개',v:2000,min:1},
 {k:'hr',l:'일 가동 시간',u:'h',v:16,min:0.1,max:24,h:'휴식 제외 계획 가동 시간'},
 {k:'oee',l:'가동률',u:'%',v:85,min:1,max:100,h:'고장·품종 교체 손실 반영 (추정값 입력)'},
 {k:'lt',l:'수동 투입·배출 시간',u:'s',v:0,min:0,h:'작업자 로딩이 설비 동작과 겹치지 않을 때'}
],calc(V){
 const R=V.rows;if(!R.length) return {err:'동작을 하나 이상 넣으세요.'};
 const T=R.map(rowT),S=[],E=[],P=[];
 R.forEach((r,i)=>{let s=0,p=null;
  if(i>0){const m=/^([apsw])(\d*)$/.exec(r.d||'p')||['','p',''];let ty=m[1]==='p'||m[1]==='a'?'a':'s',j=m[2]?+m[2]-1:i-1;if(m[1]==='p'||m[1]==='w') j=i-1;if(!(j>=0&&j<i)){ty='a';j=i-1;}
   s=ty==='a'?E[j]:S[j];p={ty,j};}
  S.push(s);E.push(s+T[i]);P.push(p);});
 const CTm=Math.max(...E),last=E.indexOf(CTm),crit=new Set();
 for(let c=last,mark=true;c!=null;){if(mark) crit.add(c);const p=P[c];if(!p) break;mark=p.ty==='a';c=p.j;}
 const CT=CTm+V.lt,sum=T.reduce((a,b)=>a+b,0),avail=V.hr*3600*V.oee/100,takt=avail/V.need,uph=3600/CT,day=avail/CT;
 const ci=[...crit].sort((a,b)=>a-b),lg=ci.reduce((a,b)=>T[b]>T[a]?b:a,ci[0]);
 const fl=[{l:'info',t:'단일 설비(스테이션) 기준. 라인은 가장 긴 공정(병목)의 C/T가 라인 C/T'},
  {l:'info',t:'실린더 = 스트로크 / 평균 속도 + 지연(밸브 응답·쿠션, 0.05~0.2 s 추정), 서보 = 사다리꼴(삼각) 속도, 정정 시간 별도'}];
 if(V.lt>0) fl.push({l:'info',t:`수동 투입·배출 ${V.lt} s를 C/T에 직렬로 더함`});
 if(CT>takt) fl.push({l:'ng',t:`택트 초과 ${nf(CT-takt,2)} s: 임계 경로의 가장 긴 동작은 ${R[lg].n||lg+1+'번'} (${nf(T[lg],2)} s)`});
 const pTxt=(r,i)=>r.k==='cyl'?`${r.a} / ${r.b} + ${r.c} = ${nf(T[i],2)} s`:r.k==='srv'?(r.a>=r.b*r.b/(r.c*1000)?`${r.a}/${r.b} + ${r.b}/${nf(r.c*1000,0)} = ${nf(T[i],2)} s`:`2·√(${r.a}/${nf(r.c*1000,0)}) = ${nf(T[i],2)} s (삼각)`):`${nf(T[i],2)} s`;
 return {
  main:{l:'설비 C/T',v:nf(CT,2),u:'s',s:`택트 ${nf(takt,2)} s 대비 ${nf(CT/takt*100,0)}%, 시간당 ${nf(uph,1)}개, 일 ${nf(day,0)}개 가능`},
  meters:[{l:'택트 대비',u:CT/takt,t:`${nf(CT,2)} / ${nf(takt,2)} s`}],
  kv:[['동작 시간 합 (모두 직렬일 때)',`${nf(sum,2)} s`],['동시 동작으로 줄인 시간',`${nf(sum-CTm,2)} s`],['임계 경로',ci.map(i=>`${i+1}`).join(' → ')],
   ['택트 타임',`${nf(takt,2)} s`],['시간당 생산 (UPH)',`${nf(uph,1)} 개/h`],['일 생산 능력',`${nf(day,0)} 개 (목표 ${nf(V.need,0)}개의 ${nf(day/V.need*100,0)}%)`]],
  steps:[...R.map((r,i)=>`${r.n||'동작'} [${CTK.find(k=>k[0]===r.k)[1]}] ${pTxt(r,i)}, ${i?depText(r.d,i):'시작'} → ${nf(S[i],2)}~${nf(E[i],2)} s${crit.has(i)?' ★':''}`),
   `설비 C/T = 마지막 동작 종료 ${nf(CTm,2)} s${V.lt>0?` + 수동 ${V.lt} s`:''} = ${nf(CT,2)} s (★ 임계 경로)`,
   `택트 = 가동 시간 × 가동률 / 생산 목표 = ${V.hr} × 3600 × ${V.oee}% / ${V.need} = ${nf(takt,2)} s`,
   `UPH = 3600 / C/T = ${nf(uph,1)} 개/h, 일 생산 = ${nf(avail,0)} s / ${nf(CT,2)} s = ${nf(day,0)} 개`],
  flags:fl,
  chart:{type:'ct',rows:R.map((r,i)=>({n:r.n||`${i+1}번`,s:S[i],e:E[i],c:crit.has(i)})),CT,CTm,takt,lt:V.lt},
  safe:'동시 동작 구간(클램프·이송 겹침)은 간섭·끼임 확인: 센서 확인 후 다음 동작으로 인터록, 사람 손이 들어가는 투입부는 라이트 커튼·양수 버튼'
 };
}},
{id:'lift',grp:'drv',tab:'리프터',name:'리프터 하중·체인·모터·브레이크',fields:[
 {g:'질량'},
 {k:'mw',l:'워크 질량',u:'kg',v:200,min:0},
 {k:'mc',l:'승강체 질량 (캐리지·지그)',u:'kg',v:150,min:0},
 {k:'mcw',l:'카운터웨이트',u:'kg',v:200,min:0,h:'없으면 0, 균형값은 승강체 + 워크/2'},
 {g:'운전'},
 {k:'v',l:'승강 속도',u:'m/min',v:15,min:0.1},
 {k:'ta',l:'가감속 시간',u:'s',v:0.5,min:0.05},
 {k:'Ff',l:'가이드 저항',u:'N',v:100,min:0,h:'LM가이드·롤러 저항 합계 (추정값 입력)'},
 {g:'구동부'},
 {k:'Dp',l:'스프로킷 피치원 지름',u:'mm',v:150,min:1},
 {k:'eta',l:'구동 효율 η',u:'',v:0.85,min:0.1,max:1,h:'감속기·체인 합산 (예)'},
 {k:'Nm',l:'모터 정격 회전수',u:'rpm',v:1700,min:1},
 {k:'sf',l:'모터 안전율',u:'',v:1.5,min:1,h:'등속 동력에 곱함, 가속 피크와 비교해 큰 값'},
 {k:'Ps',l:'선정 모터',u:'W',v:750,min:1,list:MOTORS},
 {g:'체인'},
 {k:'ns',l:'하중을 거는 체인 수',u:'줄',v:2,min:1},
 {k:'ku',l:'편하중 계수',u:'',v:1.2,min:1,h:'여러 줄 하중 불균등 (추정)'},
 {k:'Fb',l:'체인 최소 파단 하중',u:'kN',v:30,min:0.1,h:'선정 체인 카탈로그값 (예시값)'},
 {k:'sfc',l:'요구 안전율 (체인)',u:'',v:7,min:1,h:'승강용 7 이상 권장 (추정, 법규·메이커 기준 확인)'},
 {g:'브레이크'},
 {k:'Tb',l:'모터 브레이크 토크',u:'N·m',v:7.5,min:0,h:'브레이크 모터 카탈로그값 (예시값)'},
 {k:'sfb',l:'요구 브레이크 여유',u:'',v:2,min:1,h:'정지 유지 토크 대비 (추정)'}
],calc(V){
 const vs=V.v/60,a=vs/V.ta,Dm=V.Dp/1000,ml=V.mw+V.mc,me=V.mc,cw=V.mcw;
 const PH=[['상승 가속',a,1],['상승 등속',0,1],['상승 감속',-a,1],['하강 가속',-a,-1],['하강 등속',0,-1],['하강 감속',a,-1]];
 const cases=[];
 for(const [cn,m] of [['적재',ml],['공차',me]]) for(const [pn,al,dir] of PH){
  const F=(m-cw)*G+(m+cw)*al+V.Ff*dir,TL=m*(G+al)+V.Ff*dir,TC=cw*(G-al);cases.push({n:`${cn} ${pn}`,F,TL,TC,al});}
 const cMax=cases.reduce((x,y)=>Math.abs(y.F)>Math.abs(x.F)?y:x),Fmax=Math.abs(cMax.F);
 const Fc=Math.max(...cases.filter(c=>c.al===0).map(c=>Math.abs(c.F)));
 const Ns=vs/(PI*Dm)*60,ir=V.Nm/Ns,Pc=Fc*vs/V.eta,Pa=Fmax*vs/V.eta,Preq=Math.max(Pc*V.sf,Pa),Pst=up(MOTORS,Preq);
 const Tm=Fmax*Dm/2/(ir*V.eta);
 const Tch=Math.max(...cases.map(c=>Math.max(c.TL,c.TC))),Tst=Tch/V.ns*V.ku,sfc=V.Fb*1000/Tst;
 const Hs=Math.max(Math.abs(ml-cw),Math.abs(me-cw))*G,Th=Hs*Dm/2/ir,bal=V.mc+V.mw/2;
 const regen=cases.some(c=>c.F<0);
 const fl=[{l:'info',t:'구동력 F = (승강측 − 카운터웨이트)·g + (승강측 + 카운터웨이트)·a ± 가이드 저항, 적재·공차 × 6구간 중 최대'}];
 if(cw===0) fl.push({l:'info',t:'카운터웨이트 없음: 정지 유지는 브레이크가 전량 부담'});
 if(cw>me) fl.push({l:'warn',t:'공차일 때 카운터웨이트가 더 무거움: 브레이크 해제·체인 파단 시 승강체가 상승 또는 카운터웨이트 낙하'});
 if(regen) fl.push({l:'info',t:'구동력이 음(−)인 구간 = 회생 제동: 인버터 제동 저항·회생 유닛 검토'});
 if(Math.abs(cw-bal)>V.mw*0.25) fl.push({l:'info',t:`균형 카운터웨이트(참고) = 승강체 + 워크/2 = ${nf(bal,0)} kg → 적재·공차 불균형이 같아져 모터·브레이크가 작아짐`});
 return {
  main:{l:'최대 구동력 (체인 유효 장력)',v:nf(Fmax,0),u:'N',s:`${nf(Fmax/G,1)} kgf, ${cMax.n} 조건. 필요 모터 ${nf(Preq,0)} W → 표준 ${Pst?nf(Pst,0)+' W':'5.5 kW 초과'}, 감속비 1/${nf(ir,1)}`},
  meters:[{l:'모터 용량',u:Preq/V.Ps,t:`${nf(Preq,0)} / ${nf(V.Ps,0)} W`},{l:'체인 안전율',u:V.sfc/sfc,t:`${nf(sfc,1)} / 요구 ${V.sfc}`},
   {l:'브레이크',u:V.sfb*Th/Math.max(V.Tb,1e-9),t:V.Tb>0?`${nf(V.Tb/Th,2)}배 / 요구 ${V.sfb}배`:'브레이크 없음'}],
  kv:[['가감속도',`${nf(a,2)} m/s²`],['등속 최대 구동력 (적재·공차)',Nk(Fc,0)],['최대 구동력 조건',`${cMax.n}: ${nf(cMax.F,0)} N`],
   ['스프로킷 회전수',`${nf(Ns,1)} rpm`],['필요 감속비',`1/${nf(ir,1)}`],['등속 동력 / 가속 피크 동력',`${nf(Pc,0)} / ${nf(Pa,0)} W`],['모터 축 최대 토크',Tq(Tm,3)],
   ['체인 최대 장력 (전체)',Nk(Tch,0)],['체인 1줄 장력 (편하중 반영)',Nk(Tst,0)],['정지 유지 토크 (모터 축)',Tq(Th,3)],['균형 카운터웨이트 (참고)',`${nf(bal,0)} kg`]],
  steps:[`a = v / ta = ${nf(vs,3)} / ${V.ta} = ${nf(a,3)} m/s²`,
   `적재 상승 가속: F = (${nf(ml,0)} − ${nf(cw,0)}) × 9.807 + (${nf(ml,0)} + ${nf(cw,0)}) × ${nf(a,3)} + ${V.Ff} = ${nf(cases[0].F,0)} N`,
   `최대 |F| = ${nf(Fmax,0)} N (${cMax.n}), 등속 최대 = ${nf(Fc,0)} N`,
   `스프로킷 회전수 = v / (π·Dp) = ${nf(vs,3)} / (π × ${Dm}) × 60 = ${nf(Ns,1)} rpm, 감속비 = ${V.Nm} / ${nf(Ns,1)} = ${nf(ir,1)}`,
   `동력 = max(F등속·v/η × 안전율, F최대·v/η) = max(${nf(Pc,0)} × ${V.sf}, ${nf(Pa,0)}) = ${nf(Preq,0)} W`,
   `모터 토크 = F·Dp/2 / (i·η) = ${nf(Fmax,0)} × ${nf(Dm/2,3)} / (${nf(ir,1)} × ${V.eta}) = ${nf(Tm,3)} N·m`,
   `체인 장력 = max(승강측 m·(g + a) ± 저항, 카운터측 m·(g − a)) = ${nf(Tch,0)} N → 1줄 ${nf(Tch,0)} / ${V.ns} × ${V.ku} = ${nf(Tst,0)} N`,
   `체인 안전율 = 파단 하중 / 1줄 장력 = ${V.Fb} kN / ${nf(Tst,0)} N = ${nf(sfc,1)} (요구 ${V.sfc})`,
   `정지 유지 토크 = 최대 불균형 × g × Dp/2 / i = ${nf(Hs,0)} × ${nf(Dm/2,3)} / ${nf(ir,1)} = ${nf(Th,3)} N·m (효율 이득 무시)`],
  flags:fl,
  safe:'승강체 아래 진입 금지·사람 탑승 금지. 체인 이완·파단 감지(슬랙 체인 센서), 낙하 방지 장치(래칫·안전 도그, 정비용 기계식 지지대), 브레이크 모터(정전 시 유지), 상·하한 리밋 + 메카 스토퍼, 카운터웨이트 이동 구간 가드'
 };
}},
{id:'beam',grp:'mech',tab:'처짐',name:'보 처짐·굽힘 응력',fields:[
 {g:'지지·하중'},
 {k:'sup',l:'지지 조건',opt:[['cant','외팔보 (한쪽 고정)'],['simp','단순 지지 (양단 받침)'],['fix','양단 고정']],v:'simp'},
 {k:'L',l:'스팬 L',u:'mm',v:1000,min:1},
 {k:'m',l:'집중 하중 질량',u:'kg',v:50,min:0,h:'외팔보는 자유단, 그 외는 중앙에 작용'},
 {k:'wa',l:'추가 등분포 하중',u:'kg/m',v:0,min:0,h:'자중은 자동 포함'},
 {g:'단면'},
 {k:'sec',l:'단면 형상',opt:[['rect','각재 (사각 중실)'],['box','각파이프'],['rod','환봉'],['pipe','원형 파이프'],['user','직접 입력 (프로파일)']],v:'box'},
 {k:'b',l:'폭 B',u:'mm',v:50,min:0.1,show:V=>V.sec==='rect'||V.sec==='box'},
 {k:'h',l:'높이 H (하중 방향)',u:'mm',v:100,min:0.1,show:V=>V.sec==='rect'||V.sec==='box'},
 {k:'d',l:'지름 D',u:'mm',v:50,min:0.1,show:V=>V.sec==='rod'||V.sec==='pipe'},
 {k:'t',l:'두께 t',u:'mm',v:3.2,min:0.1,show:V=>V.sec==='box'||V.sec==='pipe'},
 {k:'Iu',l:'단면 2차 모멘트 I',u:'cm⁴',v:20,min:0.0001,show:V=>V.sec==='user',h:'카탈로그값 (cm⁴ = ×10⁴ mm⁴)'},
 {k:'Zu',l:'단면 계수 Z',u:'cm³',v:5,min:0.0001,show:V=>V.sec==='user',h:'cm³ = ×10³ mm³'},
 {k:'wu',l:'단위 질량',u:'kg/m',v:1.5,min:0,show:V=>V.sec==='user'},
 {g:'재질·기준'},
 {k:'mat',l:'재질',opt:[['ss','강 SS275'],['sus','SUS304'],['al','AL 6063-T5'],['al6','AL 6061-T6'],['usr','직접 입력']],v:'ss',h:'대표값 (추정), E·항복 강도는 계산 근거에 표시'},
 {k:'E',l:'탄성계수 E',u:'GPa',v:205,min:1,show:V=>V.mat==='usr'},
 {k:'rho',l:'밀도',u:'g/cm³',v:7.85,min:0.1,show:V=>V.mat==='usr'},
 {k:'sy',l:'항복 강도',u:'MPa',v:275,min:1,show:V=>V.mat==='usr'},
 {k:'sfy',l:'응력 안전율',u:'',v:3,min:1,h:'항복 대비, 정하중 2~3·충격·반복 4 이상 (추정)'},
 {k:'da',l:'허용 처짐',u:'mm',v:0.5,min:0.0001,h:'정밀 이송부 0.01~0.05, 일반 프레임 L/1000~L/2000 (추정)'}
],calc(V){
 const M0=MATS[V.mat]||{n:'직접 입력',E:V.E,rho:V.rho,sy:V.sy},E=M0.E*1000,L=V.L;
 let I,Z,A,sd;
 if(V.sec==='rect'){I=V.b*V.h**3/12;Z=V.b*V.h**2/6;A=V.b*V.h;sd=`I = B·H³/12 = ${V.b} × ${V.h}³ / 12`;}
 else if(V.sec==='box'){if(2*V.t>=Math.min(V.b,V.h)) return {err:'두께가 너무 큽니다 (2t < B, H).'};const bi=V.b-2*V.t,hi=V.h-2*V.t;I=(V.b*V.h**3-bi*hi**3)/12;Z=I/(V.h/2);A=V.b*V.h-bi*hi;sd=`I = (B·H³ − b·h³)/12 = (${V.b} × ${V.h}³ − ${nf(bi,1)} × ${nf(hi,1)}³) / 12`;}
 else if(V.sec==='rod'){I=PI*V.d**4/64;Z=PI*V.d**3/32;A=PI*V.d**2/4;sd=`I = π·D⁴/64 = π × ${V.d}⁴ / 64`;}
 else if(V.sec==='pipe'){if(2*V.t>=V.d) return {err:'두께가 너무 큽니다 (2t < D).'};const di=V.d-2*V.t;I=PI*(V.d**4-di**4)/64;Z=I/(V.d/2);A=PI*(V.d**2-di**2)/4;sd=`I = π·(D⁴ − d⁴)/64 = π × (${V.d}⁴ − ${nf(di,1)}⁴) / 64`;}
 else {I=V.Iu*1e4;Z=V.Zu*1e3;A=0;sd=`I = ${V.Iu} cm⁴ = ${nf(I,0)} mm⁴ (카탈로그)`;}
 const wself=V.sec==='user'?V.wu:M0.rho*A*1e-3,F=V.m*G,w=(V.wa+wself)*G/1000;
 const EI=E*I,C={cant:[3,8,1,1/2],simp:[48,384/5,1/4,1/8],fix:[192,384,1/8,1/12]}[V.sup];
 const dF=F*L**3/(C[0]*EI),dw=w*L**4/(C[1]*EI),d=dF+dw,MF=F*L*C[2],Mw=w*L*L*C[3],M=MF+Mw,sig=M/Z,sa=M0.sy/V.sfy;
 const yfn={cant:x=>F*x*x*(3*L-x)/(6*EI)+w*x*x*(6*L*L-4*L*x+x*x)/(24*EI),
  simp:x=>{const u=Math.min(x,L-x);return F*u*(3*L*L-4*u*u)/(48*EI)+w*x*(L**3-2*L*x*x+x**3)/(24*EI);},
  fix:x=>{const u=Math.min(x,L-x);return F*u*u*(3*L-4*u)/(48*EI)+w*x*x*(L-x)**2/(24*EI);}}[V.sup];
 const sn={cant:'외팔보',simp:'단순 지지',fix:'양단 고정'}[V.sup],at={cant:'자유단',simp:'중앙',fix:'중앙'}[V.sup],Mat={cant:'고정단',simp:'중앙',fix:'고정단'}[V.sup];
 const fd={cant:['F·L³/(3EI)','w·L⁴/(8EI)','F·L','w·L²/2'],simp:['F·L³/(48EI)','5·w·L⁴/(384EI)','F·L/4','w·L²/8'],fix:['F·L³/(192EI)','w·L⁴/(384EI)','F·L/8','w·L²/12']}[V.sup];
 const fl=[{l:'info',t:`재질 값은 대표값(추정): ${M0.n} E ${nf(M0.E,0)} GPa, 항복 ${nf(M0.sy,0)} MPa — 성적서·카탈로그로 확인`}];
 if(V.sec==='box') fl.push({l:'info',t:'각파이프 I는 코너 R을 무시한 근사: 규격표(KS D 3568 등) 값이 있으면 직접 입력 사용'});
 if(V.sup==='cant') fl.push({l:'info',t:'외팔보: 고정부(볼트·브래킷) 강성이 낮으면 실제 처짐이 더 큼'});
 if(V.sup==='fix') fl.push({l:'info',t:'양단 고정은 양끝 회전이 완전히 막힐 때 값: 볼트 체결 프레임은 단순 지지와 중간값으로 봄 (추정)'});
 return {
  main:{l:`최대 처짐 (${at})`,v:nf(d,d<0.1?4:3),u:'mm',s:`처짐비 L/δ = 1/${nf(L/d,0)}, 최대 굽힘 응력 ${nf(sig,1)} MPa (허용 ${nf(sa,1)})`},
  meters:[{l:'처짐',u:d/V.da,t:`${nf(d,3)} / ${V.da} mm`},{l:'굽힘 응력',u:sig/sa,t:`${nf(sig,1)} / ${nf(sa,1)} MPa`}],
  kv:[['단면 2차 모멘트 I',`${nf(I,0)} mm⁴ (${nf(I/1e4,2)} cm⁴)`],['단면 계수 Z',`${nf(Z,0)} mm³ (${nf(Z/1e3,2)} cm³)`],['자중',`${nf(wself,2)} kg/m`],
   ['집중 하중 F',Nk(F)],['등분포 하중 w (자중 포함)',`${nf(w*1000,1)} N/m`],['처짐: 집중 / 분포',`${nf(dF,4)} / ${nf(dw,4)} mm`],['최대 모멘트',`${nf(M/1000,1)} N·m (${Mat})`],['허용 응력',`${nf(M0.sy,0)} / ${V.sfy} = ${nf(sa,1)} MPa`]],
  steps:[`${sd} = ${nf(I,0)} mm⁴, Z = ${nf(Z,0)} mm³`,
   `w = (추가 ${V.wa} + 자중 ${nf(wself,2)}) kg/m × 9.807 = ${nf(w*1000,1)} N/m = ${nf(w,4)} N/mm`,
   `${sn} 집중: δF = ${fd[0]} = ${nf(F,1)} × ${L}³ / (${C[0]} × ${nf(E,0)} × ${nf(I,0)}) = ${nf(dF,4)} mm`,
   `${sn} 분포: δw = ${fd[1]} = ${nf(dw,4)} mm → δ = ${nf(d,4)} mm`,
   `M = ${fd[2]} + ${fd[3]} = ${nf(MF,0)} + ${nf(Mw,0)} = ${nf(M,0)} N·mm`,
   `σ = M / Z = ${nf(M,0)} / ${nf(Z,0)} = ${nf(sig,2)} MPa`],
  flags:fl,
  chart:{type:'beam',sup:V.sup,L,y:yfn,d,F:F>0,w:w>0}
 };
}},
{id:'shock',grp:'mech',tab:'쇼크업소버',name:'쇼크업소버 흡수 에너지',fields:[
 {g:'충돌 조건'},
 {k:'m',l:'충돌 질량 m',u:'kg',v:20,min:0.01,h:'이동체 + 워크'},
 {k:'v',l:'충돌 속도 v',u:'m/s',v:0.5,min:0.001,h:'실린더는 평균 속도의 1.5~2배 (추정)'},
 {k:'dir',l:'이동 방향',opt:[['h','수평'],['dn','수직 하강'],['up','수직 상승'],['inc','경사 하강']],v:'h'},
 {k:'th',l:'경사각',u:'°',v:30,min:0,max:90,show:V=>V.dir==='inc'},
 {k:'F',l:'추진력 (실린더·모터)',u:'N',v:300,min:0,h:'스트로크 끝까지 미는 힘, 없으면 0'},
 {k:'n',l:'작동 빈도',u:'회/분',v:20,min:0},
 {g:'선정 쇼크업소버 (카탈로그)'},
 {k:'S',l:'스트로크 S',u:'mm',v:15,min:0.1},
 {k:'Emax',l:'최대 흡수 에너지',u:'J/회',v:20,min:0.001,h:'예시값 — 카탈로그값 입력'},
 {k:'Eh',l:'시간당 허용 에너지',u:'J/h',v:30000,min:0.001,h:'카탈로그가 J/min이면 ×60'},
 {k:'Mmax',l:'허용 상당 질량',u:'kg',v:100,min:0.001}
],calc(V){
 const ang=V.dir==='dn'?90:V.dir==='up'?-90:V.dir==='inc'?V.th:0,Fg=V.m*G*Math.sin(ang*PI/180),Fp=Math.max(V.F+Fg,0);
 const E1=V.m*V.v**2/2,E2=Fp*V.S/1000,E=E1+E2,Eh=E*V.n*60,Me=2*E/V.v**2,Fav=E/(V.S/1000),dec=V.v**2/(2*V.S/1000);
 const fl=[{l:'info',t:'추진력은 스트로크 끝까지 계속 작용한다고 가정 (실린더는 공급압 × 면적)'}];
 if(E2>E1) fl.push({l:'info',t:'추진력 에너지가 운동 에너지보다 큼: 실린더 감압·속도 조절로 줄일 수 있음'});
 if(V.dir==='up'&&V.F<V.m*G) fl.push({l:'info',t:'상승 충돌: 추진력이 자중보다 작아 추진 에너지 0으로 계산'});
 const mt=[{l:'흡수 에너지 (1회)',u:E/V.Emax,t:`${nf(E,2)} / ${V.Emax} J`},{l:'상당 질량',u:Me/V.Mmax,t:`${nf(Me,1)} / ${V.Mmax} kg`}];
 if(V.n>0) mt.splice(1,0,{l:'시간당 에너지',u:Eh/V.Eh,t:`${nf(Eh,0)} / ${nf(V.Eh,0)} J/h`});
 return {
  main:{l:'1회 흡수 에너지 E',v:nf(E,2),u:'J',s:`운동 ${nf(E1,2)} J + 추진 ${nf(E2,2)} J, 상당 질량 ${nf(Me,1)} kg, 시간당 ${nf(Eh,0)} J`},
  meters:mt,
  kv:[['운동 에너지 E₁',`${nf(E1,3)} J`],['추진력 합계 (중력 포함)',Nk(Fp)],['추진 에너지 E₂',`${nf(E2,3)} J`],['시간당 흡수 에너지',`${nf(Eh,0)} J/h`],['상당 질량 Me',`${nf(Me,1)} kg`],['평균 감속력',Nk(Fav,0)],['평균 감속도 (운동분)',`${nf(dec,1)} m/s² (${nf(dec/G,2)} G)`]],
  steps:[`E₁ = ½·m·v² = 0.5 × ${V.m} × ${V.v}² = ${nf(E1,3)} J`,
   `추진력 = F + m·g·sinθ = ${V.F} + ${V.m} × 9.807 × sin ${ang}° = ${nf(V.F+Fg,1)} N${V.F+Fg<0?' → 0':''}`,
   `E₂ = 추진력 × S = ${nf(Fp,1)} × ${V.S/1000} = ${nf(E2,3)} J, E = ${nf(E,3)} J`,
   `시간당 = E × 빈도 × 60 = ${nf(E,3)} × ${V.n} × 60 = ${nf(Eh,0)} J/h`,
   `Me = 2·E / v² = 2 × ${nf(E,3)} / ${V.v}² = ${nf(Me,2)} kg`,
   `평균 감속력 = E / S = ${nf(E,3)} / ${V.S/1000} = ${nf(Fav,0)} N (피크는 이보다 큼)`],
  flags:fl,
  safe:'쇼크업소버는 스토퍼가 아님: 쇼크업소버 스트로크 끝 직전에 메카 스토퍼 별도 설치. 충돌부 손 끼임 가드, 오일 누설·로드 복귀 불량 시 즉시 교체'
 };
}},
{id:'air',grp:'proc',tab:'공기',name:'공압 실린더 공기 소비량',fields:[
 {g:'실린더'},
 {k:'D',l:'보어 D',u:'mm',v:50,min:1,list:BORES},
 {k:'d',l:'로드 지름 d',u:'mm',v:20,min:0},
 {k:'S',l:'스트로크 S',u:'mm',v:100,min:0.1},
 {k:'act',l:'작동 형식',opt:[['dbl','복동'],['sgl','단동 (전진만 공기)']],v:'dbl'},
 {k:'P',l:'사용 압력 P',u:'MPa',v:0.5,min:0.01,max:1.6},
 {k:'n',l:'왕복 횟수',u:'회/분',v:10,min:0},
 {k:'N',l:'같은 실린더 수',u:'개',v:4,min:1},
 {k:'vp',l:'피스톤 속도',u:'mm/s',v:300,min:1,h:'순간 최대 유량 계산용'},
 {g:'배관 (밸브 ~ 실린더)'},
 {k:'di',l:'튜브 내경',u:'mm',v:5,min:0,h:'외경 Ø8 튜브 내경 5~6 (재질별, 카탈로그 확인)'},
 {k:'Lt',l:'튜브 길이 (한쪽)',u:'m',v:1,min:0},
 {g:'공급·비용'},
 {k:'k',l:'여유율',u:'',v:1.2,min:1,h:'누설·확장 대비 1.2~1.5 (추정)'},
 {k:'Qa',l:'공급 가능 유량',u:'L/min',v:1000,min:0.01,h:'이 설비에 배정된 압축공기 (ANR, 예시값)'},
 {k:'sp',l:'압축기 비동력',u:'kW/(m³/min)',v:7,min:0.1,h:'0.7 MPa급 스크류 압축기 대표값 (추정)'},
 {k:'hr',l:'일 가동 시간',u:'h',v:16,min:0,max:24},
 {k:'won',l:'전력 단가',u:'원/kWh',v:0,min:0,h:'0이면 비용 계산 안 함'}
],calc(V){
 if(V.d>=V.D) return {err:'로드 지름은 보어보다 작아야 합니다.'};
 const dbl=V.act==='dbl',cr=(V.P+0.1013)/0.1013,Af=PI*V.D**2/4,Ab=PI*(V.D**2-V.d**2)/4,Vc=(Af+(dbl?Ab:0))*V.S,Vt=PI*V.di**2/4*V.Lt*1000*(dbl?2:1);
 const q=(Vc+Vt)*cr/1e6,Q=q*V.n*V.N,Qk=Q*V.k,kW=Qk/1000*V.sp,kWh=kW*V.hr,Qp=Af*V.vp*cr*60/1e6*V.N;
 const fl=[{l:'info',t:'ANR: 20 °C, 101.3 kPa 기준 자유공기 환산 (L/min)'},{l:'info',t:'에어 블로우·진공 이젝터는 소비가 매우 커서 별도 합산'}];
 if(Qp>V.Qa) fl.push({l:'warn',t:`동시 작동 시 순간 유량 ${nf(Qp,0)} L/min이 공급 유량보다 큼: 서지 탱크·배관 지름 확인`});
 return {
  main:{l:'평균 공기 소비량 (여유율 반영)',v:nf(Qk,1),u:'L/min',s:`ANR, ${nf(Qk/1000,3)} m³/min, 압축기 동력 약 ${nf(kW,2)} kW (추정)`},
  meters:[{l:'공급 유량 대비',u:Qk/V.Qa,t:`${nf(Qk,1)} / ${nf(V.Qa,0)} L/min`}],
  kv:[['압축비 (P + 0.1013)/0.1013',nf(cr,2)],['실린더 1회 왕복 체적',`${nf(Vc/1e6,4)} L`],['튜브 체적 (1회)',`${nf(Vt/1e6,4)} L`],['1개 1회 자유공기',`${nf(q,4)} L`],
   ['평균 소비 (여유율 전)',`${nf(Q,1)} L/min`],['순간 최대 유량 (동시 작동, 참고)',`${nf(Qp,0)} L/min`],['압축기 동력 (추정)',`${nf(kW,2)} kW, 하루 ${nf(kWh,1)} kWh`],
   ...(V.won>0?[['전력 비용 (추정)',`하루 ${nf(kWh*V.won,0)} 원`]]:[])],
  steps:[`압축비 = (${V.P} + 0.1013) / 0.1013 = ${nf(cr,3)}`,
   dbl?`체적 = (π·D²/4 + π·(D² − d²)/4) × S = (${nf(Af,0)} + ${nf(Ab,0)}) × ${V.S} = ${nf(Vc,0)} mm³`:`체적 = π·D²/4 × S = ${nf(Af,0)} × ${V.S} = ${nf(Vc,0)} mm³`,
   `튜브 = π·di²/4 × L × ${dbl?2:1} = ${nf(Vt,0)} mm³`,
   `자유공기 = (${nf(Vc,0)} + ${nf(Vt,0)}) × ${nf(cr,3)} / 10⁶ = ${nf(q,4)} L/회`,
   `Q = ${nf(q,4)} × ${V.n} 회/분 × ${V.N} 개 × 여유 ${V.k} = ${nf(Qk,2)} L/min`,
   `동력 ≈ ${nf(Qk/1000,4)} m³/min × ${V.sp} = ${nf(kW,3)} kW (비동력 추정값)`,
   `순간 유량 = π·D²/4 × v × 압축비 × 60 × 개수 = ${nf(Af,0)} × ${V.vp} × ${nf(cr,3)} × 60 / 10⁶ × ${V.N} = ${nf(Qp,1)} L/min`],
  flags:fl,
  safe:'잔압 배출 밸브로 정비 전 잔압 제거, 공급 재개 시 급작동 방지(슬로우 스타트 밸브), 공압 차단 시 수직 실린더 낙하 방지'
 };
}},
{id:'bolt',grp:'mech',tab:'볼트',name:'볼트 체결 토크·미끄럼 검토',fields:[
 {g:'볼트'},
 {k:'sz',l:'호칭 (보통 나사)',opt:BOLTS.map(b=>[b[0],`${b[0]} (P${b[1]})`]),v:'M10'},
 {k:'cls',l:'강도 구분',opt:[['8.8','8.8'],['10.9','10.9'],['12.9','12.9'],['A2-70','A2-70 (SUS)']],v:'10.9'},
 {k:'K',l:'토크 계수 K',opt:[['0.2','0.20 무윤활'],['0.15','0.15 오일'],['0.12','0.12 MoS₂']],v:'0.2',h:'대표값 (추정): 표면처리·윤활제별 메이커값 확인'},
 {k:'c',l:'체결력 / 항복 비',u:'',v:0.7,min:0.1,max:0.9,h:'항복 응력의 70% (관행, 추정)'},
 {g:'이음부 하중'},
 {k:'n',l:'볼트 수',u:'개',v:4,min:1},
 {k:'Fs',l:'전단 하중 (미끄럼 방향)',u:'N',v:3000,min:0},
 {k:'mu',l:'접촉면 마찰계수 μ',u:'',v:0.15,min:0.01,max:1,h:'기계 가공 강재 무도장 0.1~0.2 (추정)'},
 {k:'fs',l:'마찰면 수',u:'면',v:1,min:1},
 {k:'sfs',l:'미끄럼 안전율',u:'',v:1.5,min:1},
 {k:'Fa',l:'축 방향 하중 (분리 방향, 합계)',u:'N',v:0,min:0},
 {k:'phi',l:'내력 계수 Φ',u:'',v:0.2,min:0,max:1,h:'외력 중 볼트가 받는 비율 0.1~0.3 (추정)'},
 {g:'암나사'},
 {k:'nut',l:'암나사 재질',opt:[['st','강·너트'],['fc','주철'],['al','알루미늄']],v:'st'}
],calc(V){
 const b=BOLTS.find(x=>x[0]===V.sz)||BOLTS[5],d=+b[0].slice(1),As=b[2],S=BCLS(V.cls,d),K=+V.K;
 const Fi=V.c*S.Rp*As,T=K*d*Fi/1000,Fab=V.Fa/V.n,Fb=Fi+V.phi*Fab,Fpr=S.Sp*As,Fr=Fi-(1-V.phi)*Fab,cap=V.mu*Math.max(Fr,0)*V.n*V.fs,need=V.Fs*V.sfs;
 const eng={st:'1.0d 이상 (표준 너트 높이 약 0.8d)',fc:'1.5d 이상',al:'2.0d 이상'}[V.nut];
 const fl=[{l:'info',t:'토크 관리는 K 산포로 체결력이 ±20~30% 흩어짐 (추정): 중요부는 토크 렌치·마킹, 필요 시 각도법'},{l:'info',t:`암나사 체결 길이 ${eng} (일반 권장, 추정)`}];
 if(Fr<=0) fl.push({l:'ng',t:'축 방향 외력으로 이음부가 벌어짐: 볼트 수·호칭을 키우세요'});
 if((V.cls==='12.9'||V.cls==='10.9')&&V.nut!=='st') fl.push({l:'warn',t:'고강도 볼트 + 연질 암나사: 나사산이 먼저 뭉개짐. 체결 길이 확보·헬리서트 사용'});
 if(V.cls==='A2-70') fl.push({l:'info',t:'SUS 볼트는 갈링(눌어붙음) 주의: 윤활제 사용·저속 체결. 보증 하중 대신 0.2% 내력 사용'});
 const mt=[{l:'볼트 하중',u:Fb/Fpr,t:`${nf(Fb,0)} / ${nf(Fpr,0)} N`}];
 if(V.Fs>0) mt.unshift({l:'미끄럼',u:need/Math.max(cap,1e-9),t:`${nf(need,0)} / ${nf(cap,0)} N`});
 if(V.Fa>0) mt.push({l:'이음부 분리',u:(1-V.phi)*Fab/Fi,t:`외력 ${nf((1-V.phi)*Fab,0)} / 체결력 ${nf(Fi,0)} N`});
 return {
  main:{l:'체결 토크 T',v:nf(T,T<10?2:1),u:'N·m',s:`${nf(T*100/G,1)} kgf·cm, 초기 체결력 ${nf(Fi,0)} N/개 (${nf(Fi/G,0)} kgf)`},
  meters:mt,
  kv:[['유효 단면적 As',`${As} mm² (피치 ${b[1]})`],['항복 / 보증 응력',`${S.Rp} / ${S.Sp} MPa`],['초기 체결력 Fi (1개)',Nk(Fi,0)],['체결 토크 T',Tq(T)],
   ['미끄럼 한계 (마찰)',Nk(cap,0)],['볼트 최대 하중 (1개)',Nk(Fb,0)],['잔류 체결력 (1개)',Nk(Fr,0)]],
  steps:[`Fi = 체결비 × 항복 응력 × As = ${V.c} × ${S.Rp} × ${As} = ${nf(Fi,0)} N`,
   `T = K·d·Fi = ${K} × ${d} mm × ${nf(Fi,0)} N = ${nf(T*1000,0)} N·mm = ${nf(T,2)} N·m`,
   `볼트 1개 축 외력 = ${V.Fa} / ${V.n} = ${nf(Fab,1)} N, 볼트 하중 = Fi + Φ·Fa = ${nf(Fb,0)} N (보증 하중 ${S.Sp} × ${As} = ${nf(Fpr,0)} N)`,
   `잔류 체결력 = Fi − (1 − Φ)·Fa = ${nf(Fr,0)} N`,
   `미끄럼 한계 = μ × 잔류 체결력 × 볼트 수 × 마찰면 = ${V.mu} × ${nf(Math.max(Fr,0),0)} × ${V.n} × ${V.fs} = ${nf(cap,0)} N, 필요 = ${V.Fs} × ${V.sfs} = ${nf(need,0)} N`],
  flags:fl,
  safe:'매달린 하중을 지지하는 체결부는 볼트 1개가 빠져도 버티도록 개수·여유 확보, 풀림 방지(나사 고정제·와셔)와 정기 토크 점검'
 };
}},
{id:'robot',grp:'mech',tab:'로봇 손목',name:'로봇 손목 부하 (모멘트·관성)',fields:[
 {g:'로봇 허용값 (카탈로그)'},
 {k:'Mp',l:'가반 질량',u:'kg',v:20,min:0.1,h:'예시값 — 사용 로봇 카탈로그로 바꾸세요'},
 {k:'Lf',l:'플랜지면 ~ J5 회전 중심',u:'mm',v:100,min:0},
 {k:'Ma45',l:'허용 모멘트 J4·J5',u:'N·m',v:40,min:0.01,h:'J4·J5 값이 다르면 작은 값'},
 {k:'Ma6',l:'허용 모멘트 J6',u:'N·m',v:20,min:0.01},
 {k:'Ja45',l:'허용 관성 J4·J5',u:'kg·m²',v:1.5,min:0.0001},
 {k:'Ja6',l:'허용 관성 J6',u:'kg·m²',v:0.8,min:0.0001},
 {g:'그리퍼 (핸드)'},
 {k:'mg',l:'질량',u:'kg',v:4,min:0},
 {k:'zg',l:'무게중심 높이 (플랜지면에서)',u:'mm',v:80,min:0},
 {k:'rg',l:'무게중심 편심 (J6 축에서)',u:'mm',v:0,min:0},
 {k:'ag',l:'외형 가로 a',u:'mm',v:200,min:0},
 {k:'bg',l:'외형 세로 b',u:'mm',v:120,min:0},
 {k:'hg',l:'외형 높이 h (J6 축 방향)',u:'mm',v:100,min:0},
 {g:'워크'},
 {k:'mw',l:'질량',u:'kg',v:6,min:0},
 {k:'zw',l:'무게중심 높이 (플랜지면에서)',u:'mm',v:160,min:0},
 {k:'rw',l:'무게중심 편심 (J6 축에서)',u:'mm',v:20,min:0},
 {k:'aw',l:'외형 가로 a',u:'mm',v:300,min:0},
 {k:'bw',l:'외형 세로 b',u:'mm',v:200,min:0},
 {k:'hw',l:'외형 높이 h',u:'mm',v:50,min:0}
],calc(V){
 const B=[{n:'그리퍼',m:V.mg,z:V.zg,r:V.rg,a:V.ag,b:V.bg,h:V.hg},{n:'워크',m:V.mw,z:V.zw,r:V.rw,a:V.aw,b:V.bw,h:V.hw}];
 const M=B[0].m+B[1].m;if(M<=0) return {err:'그리퍼나 워크 질량을 넣으세요.'};
 let M45=0,M6=0,J45=0,J6=0;const ln=[];
 for(const o of B){const r5=Math.hypot(V.Lf+o.z,o.r),I5=o.m*(Math.max(o.a,o.b)**2+o.h**2)/12,I6=o.m*(o.a**2+o.b**2)/12;
  M45+=o.m*G*r5/1000;M6+=o.m*G*o.r/1000;J45+=(I5+o.m*r5*r5)/1e6;J6+=(I6+o.m*o.r*o.r)/1e6;
  ln.push(`${o.n}: J5까지 r = √((${V.Lf} + ${o.z})² + ${o.r}²) = ${nf(r5,1)} mm, 자체 관성(J5) = m·(a² + h²)/12 = ${nf(I5/1e6,4)}, (J6) = m·(a² + b²)/12 = ${nf(I6/1e6,4)} kg·m²`);}
 const zc=(B[0].m*B[0].z+B[1].m*B[1].z)/M,rc=(B[0].m*B[0].r+B[1].m*B[1].r)/M;
 return {
  main:{l:'J4·J5 모멘트',v:nf(M45,2),u:'N·m',s:`합계 ${nf(M,1)} kg, J6 모멘트 ${nf(M6,2)} N·m, 관성 J4·J5 ${nf(J45,3)} / J6 ${nf(J6,3)} kg·m²`},
  meters:[{l:'가반 질량',u:M/V.Mp,t:`${nf(M,1)} / ${V.Mp} kg`},{l:'J4·J5 모멘트',u:M45/V.Ma45,t:`${nf(M45,2)} / ${V.Ma45} N·m`},{l:'J6 모멘트',u:M6/V.Ma6,t:`${nf(M6,2)} / ${V.Ma6} N·m`},
   {l:'J4·J5 관성',u:J45/V.Ja45,t:`${nf(J45,3)} / ${V.Ja45} kg·m²`},{l:'J6 관성',u:J6/V.Ja6,t:`${nf(J6,3)} / ${V.Ja6} kg·m²`}],
  kv:[['합계 질량',`${nf(M,2)} kg`],['합성 무게중심 (플랜지면에서 / J6 편심)',`${nf(zc,1)} / ${nf(rc,1)} mm`],['J4·J5 모멘트',Tq(M45,2)],['J6 모멘트',Tq(M6,2)],['J4·J5 관성',`${nf(J45,4)} kg·m²`],['J6 관성',`${nf(J6,4)} kg·m²`]],
  steps:[...ln,`M(J4·J5) = Σ m·g·r = ${nf(M45,3)} N·m, M(J6) = Σ m·g·편심 = ${nf(M6,3)} N·m`,`J(J4·J5) = Σ (자체 관성 + m·r²) = ${nf(J45,4)} kg·m², J(J6) = Σ (자체 관성 + m·편심²) = ${nf(J6,4)} kg·m²`],
  flags:[{l:'info',t:'모멘트는 두 물체의 편심이 같은 방향이라고 보고 더한 보수적 값, 관성은 직육면체 근사'},{l:'info',t:'축 이름은 메이커마다 다름: FANUC J4·J5·J6 = 야스카와 R·B·T. 허용값 정의(손목 중심 기준 등) 카탈로그 확인'},{l:'info',t:'가반 질량 이내라도 모멘트·관성 초과 시 감속기 수명·정지 정밀도 저하'}],
  safe:'공압 그리퍼는 공급압 저하·정전 시 워크 낙하: 보지 기능(스프링 클램프·체크 밸브)과 낙하 영역 출입 통제, 안전 펜스·인터록'
 };
}}
];

const store={get(k,d){try{const s=localStorage.getItem('dc.'+k);return s==null?d:JSON.parse(s)}catch(e){return d}},set(k,v){try{localStorage.setItem('dc.'+k,JSON.stringify(v))}catch(e){}}};
const def=m=>Object.fromEntries(m.fields.filter(f=>f.k).map(f=>[f.k,String(f.v)]));
const vals={};
for(const m of MODS){const d=def(m),s=store.get('v.'+m.id,{});for(const k in d) if(s&&typeof s[k]==='string') d[k]=s[k];vals[m.id]=d;}
let cur=store.get('tab','cyl');if(!MODS.some(m=>m.id===cur)) cur='cyl';
const mod=()=>MODS.find(m=>m.id===cur);
const LV={ok:'적합',warn:'주의',ng:'부적합'},ORD=['ok','warn','ng'];
const lvOf=x=>!Number.isFinite(x.u)?'ng':x.u<=0.8?'ok':x.u<=1?'warn':x.soft?'warn':'ng';
const say=t=>{$('#msg').textContent=t;};
const p2=n=>String(n).padStart(2,'0');
const ts=()=>{const d=new Date();return `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;};
const fnStamp=()=>{const d=new Date();return `${d.getFullYear()}${p2(d.getMonth()+1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;};
let last=null,undo=null,chart=null;

const fig=$('#fig'),svg=fig.querySelector('svg');
const draw=()=>{
 if(!chart||fig.hidden) return;
 const W=svg.clientWidth,H=svg.clientHeight;if(!W||!H) return;
 if(chart.type==='ct') return drawCT(W,H);
 if(chart.type==='beam') return drawBeam(W,H);
 const c=chart,L=48,Rr=12,T=14,B=26,w=W-L-Rr,h=H-T-B,hs=h*0.4,gap=12,ht=h-hs-gap,tt=2*c.ta+c.tc+c.ts;
 const X=t=>L+t/tt*w,ys=v=>T+hs-v/c.N*hs*0.85;
 const hi=Math.max(c.T1,c.TL,c.Th,c.Tr,0)*1.15,lo=Math.min(c.T3,0)*1.15,span=(hi-lo)||1,yt=v=>T+hs+gap+(hi-v)/span*ht;
 const t1=c.ta,t2=c.ta+c.tc,t3=2*c.ta+c.tc,nar=W<520;
 svg.innerHTML=`<line class="ax" x1="${L}" x2="${W-Rr}" y1="${ys(0)}" y2="${ys(0)}"/><line class="ax" x1="${L}" x2="${W-Rr}" y1="${yt(0)}" y2="${yt(0)}"/>`+
  `<path class="sp" d="M${X(0)} ${ys(0)}L${X(t1)} ${ys(c.N)}L${X(t2)} ${ys(c.N)}L${X(t3)} ${ys(0)}Z"/>`+
  `<line class="rm" x1="${X(0)}" x2="${X(tt)}" y1="${yt(c.Tr)}" y2="${yt(c.Tr)}"/>`+
  `<path class="tq" d="M${X(0)} ${yt(c.T1)}H${X(t1)}V${yt(c.TL)}H${X(t2)}V${yt(c.T3)}H${X(t3)}V${yt(c.Th)}H${X(tt)}"/>`+
  `<text x="6" y="${T+12}" class="mu">속도</text><text x="6" y="${T+hs+gap+12}" class="mu">토크</text>`+
  `<text x="${X(t1)+6}" y="${ys(c.N)-6}">${nf(c.N,0)} rpm</text>`+
  `<text x="${X(t1)+6}" y="${yt(c.T1)+5}">${nar?'피크':'피크 토크'} ${nf(c.T1,3)} N·m</text>`+
  `<text x="${X(tt)-4}" y="${yt(c.Tr)-6}" text-anchor="end">${nar?'실효':'실효 토크'} ${nf(c.Tr,3)}</text>`+
  `<text x="${W-Rr}" y="${H-8}" text-anchor="end" class="mu">1사이클 ${nf(tt,2)} s (편도 이동 + 정지)</text>`;
};
const nice=x=>[0.1,0.2,0.5,1,2,5,10,20,50,100,200,500].find(s=>s>=x)||1000;
const cut=(t,n)=>t.length>n?t.slice(0,n-1)+'…':t;
function drawCT(W,H){
 const c=chart,n=c.rows.length,nar=W<520,L=nar?84:Math.min(160,W*0.26),Rr=16,T=40,B=24,rh=(H-T-B)/n,tm=Math.max(c.CT,c.takt)*1.06,w=W-L-Rr,X=t=>L+t/tm*w,st=nice(tm/(nar?4:8));
 let s='';
 for(let t=0;t<=tm+1e-9;t+=st) s+=`<line class="ax" x1="${X(t)}" x2="${X(t)}" y1="${T}" y2="${H-B}"/><text x="${X(t)}" y="${H-7}" text-anchor="middle" class="mu">${nf(t,st<1?1:0)}</text>`;
 if(c.lt>0) s+=`<rect class="lbd" x="${X(c.CTm)}" y="${T}" width="${Math.max(0,X(c.CT)-X(c.CTm))}" height="${H-T-B}"/>`;
 c.rows.forEach((r,i)=>{const y=T+i*rh,bh=Math.max(6,Math.min(14,rh*0.56));s+=`<text x="${L-8}" y="${y+rh/2+4}" text-anchor="end"${r.c?'':' class="mu"'}>${esc(cut(r.n,nar?6:12))}</text><rect class="${r.c?'cb':'nb'}" x="${X(r.s)}" y="${y+(rh-bh)/2}" width="${Math.max(2,X(r.e)-X(r.s))}" height="${bh}" rx="2"/>`;});
 const xc=X(c.CT),xt=X(c.takt);
 s+=`<line class="ctl" x1="${xc}" x2="${xc}" y1="${T-24}" y2="${H-B}"/><line class="rm" x1="${xt}" x2="${xt}" y1="${T-8}" y2="${H-B}"/>`;
 s+=`<text x="${xc+(xc>W-110?-5:5)}" y="${T-28}" text-anchor="${xc>W-110?'end':'start'}">C/T ${nf(c.CT,2)} s</text>`;
 s+=`<text x="${xt+(xt>W-110?-5:5)}" y="${T-12}" text-anchor="${xt>W-110?'end':'start'}" class="tk">택트 ${nf(c.takt,2)} s</text>`;
 svg.innerHTML=s;
}
function drawBeam(W,H){
 const c=chart,P=W<520?26:48,x0=P,x1=W-P,yb=H*0.34,amp=H*0.34,X=x=>x0+x/c.L*(x1-x0),ys=x=>yb+(c.d>0?c.y(x)/c.d:0)*amp;
 const pts=[];for(let i=0;i<=80;i++){const x=c.L*i/80;pts.push(`${X(x).toFixed(1)},${ys(x).toFixed(1)}`);}
 const wall=(x,sd)=>`<rect class="wl" x="${sd<0?x-12:x}" y="${yb-30}" width="12" height="60"/>`,tri=x=>`<path class="sp2" d="M${x} ${yb+2}l-10 17h20z"/>`;
 let s=`<line class="ax" x1="${x0}" x2="${x1}" y1="${yb}" y2="${yb}" stroke-dasharray="5 4"/><polyline class="bm" points="${pts.join(' ')}"/>`;
 s+=c.sup==='cant'?wall(x0,-1):c.sup==='fix'?wall(x0,-1)+wall(x1,1):tri(x0)+tri(x1);
 const xl=c.sup==='cant'?c.L:c.L/2,ya=ys(xl);
 if(c.w) for(let i=1;i<10;i++){const x=c.L*i/10,yy=ys(x);s+=`<path class="arw" d="M${X(x)} ${yy-22}V${yy-5}m-3.5 -5l3.5 5l3.5 -5"/>`;}
 if(c.F) s+=`<line class="ar" x1="${X(xl)}" x2="${X(xl)}" y1="${ya-46}" y2="${ya-9}"/><path class="ah" d="M${X(xl)} ${ya-3}l-6 -10h12z"/>`;
 s+=`<text x="${Math.min(Math.max(X(xl),70),W-70)}" y="${Math.min(H-8,ya+24)}" text-anchor="middle">δ = ${nf(c.d,c.d<0.1?4:3)} mm</text><text x="${W-8}" y="16" text-anchor="end" class="mu">처짐 과장 표시</text>`;
 svg.innerHTML=s;
}
const ro=new ResizeObserver(draw);ro.observe(fig);

function tabs(){
 const M=id=>MODS.find(x=>x.id===id);
 $('#tabs').innerHTML=GROUPS.map(([g,l,ids])=>`<div class="tgp" role="presentation"><span class="tg" aria-hidden="true">${l}</span>${ids.map(id=>`<button role="tab" type="button" data-id="${id}" aria-selected="${id===cur}" aria-controls="form">${M(id).tab}</button>`).join('')}</div>`).join('');
 $('#tabsel').innerHTML=GROUPS.map(([g,l,ids])=>`<optgroup label="${l}">${ids.map(id=>`<option value="${id}"${id===cur?' selected':''}>${M(id).tab} · ${M(id).name}</option>`).join('')}</optgroup>`).join('');
}
const normD=(d,i)=>{if(i===0) return 'p';const m=/^([apsw])(\d*)$/.exec(d);if(!m) return 'p';if(m[1]==='p'||m[1]==='w') return m[1];const j=+m[2]-1;if(!(j>=0&&j<i)) return 'p';if(j===i-1) return m[1]==='a'?'p':'w';return m[1]+m[2];};
const parseRows=s=>{let a;try{a=JSON.parse(s);}catch(e){a=null;}if(!Array.isArray(a)||!a.length) a=JSON.parse(JSON.stringify(CT0));return a.slice(0,30).map((r,i)=>({n:String(r&&r.n!=null?r.n:'').slice(0,40),k:CTP[r&&r.k]?r.k:'t',a:String(r&&r.a!=null?r.a:''),b:String(r&&r.b!=null?r.b:''),c:String(r&&r.c!=null?r.c:''),d:normD(String(r&&r.d||'p'),i)}));};
function rowsHtml(R,k){
 const rows=parseRows(R[k]);
 return `<div class="rows">${rows.map((r,i)=>`<div class="rw" data-i="${i}"><div class="rw1"><span class="no">${i+1}</span><input class="nm" id="ct-${i}-n" data-r="${i}" data-c="n" maxlength="40" value="${esc(r.n)}" placeholder="동작명" aria-label="${i+1}번 동작명" autocomplete="off" enterkeyhint="next"><select id="ct-${i}-k" data-r="${i}" data-c="k" aria-label="${i+1}번 동작 종류">${CTK.map(([a,b])=>`<option value="${a}"${r.k===a?' selected':''}>${b}</option>`).join('')}</select><button type="button" class="btn ic" data-act="del" data-i="${i}" aria-label="${i+1}번 동작 삭제">✕</button></div><div class="rw2">${CTP[r.k].map(([c,l,u])=>`<label class="pi"><span>${l}</span><input id="ct-${i}-${c}" data-r="${i}" data-c="${c}" inputmode="decimal" enterkeyhint="next" autocomplete="off" value="${esc(r[c])}"><em>${u}</em></label>`).join('')}${i?`<select class="dep" id="ct-${i}-d" data-r="${i}" data-c="d" aria-label="${i+1}번 시작 조건">${depOpts(i).map(([a,b])=>`<option value="${a}"${r.d===a?' selected':''}>${b}</option>`).join('')}</select>`:'<span class="dep0">사이클 시작</span>'}<span class="rt" id="ct-${i}-t"></span></div></div>`).join('')}</div><button type="button" class="btn" data-act="add">+ 동작 추가</button>`;
}
function go(id){cur=id;store.set('tab',id);undo=null;$('#undo').hidden=true;tabs();form();run();}

function form(){
 const m=mod(),R=vals[m.id];
 for(const f of m.fields) if(f.opt&&!f.opt.some(o=>o[0]===R[f.k])) R[f.k]=String(f.v);
 let h=`<h2>${m.name}</h2><p class="note">처음 값은 예시입니다. 입력값은 이 기기에 기억됩니다.</p>`;
 for(const f of m.fields){
  if(f.show&&!f.show(R)) continue;
  if(f.g){h+=`<h3>${f.g}</h3>`;continue;}
  if(f.t==='rows'){h+=rowsHtml(R,f.k);continue;}
  const id=`f-${m.id}-${f.k}`,lab=`<label for="${id}">${f.l}${f.h?`<small>${f.h}</small>`:''}</label>`;
  if(f.opt) h+=`<div class="f">${lab}<select id="${id}" data-k="${f.k}">${f.opt.map(([a,b])=>`<option value="${a}"${R[f.k]===a?' selected':''}>${b}</option>`).join('')}</select></div>`;
  else h+=`<div class="f">${lab}<input id="${id}" data-k="${f.k}" inputmode="decimal" enterkeyhint="next" autocomplete="off" value="${esc(R[f.k])}"${f.list?` list="dl-${id}"`:''}><span class="u">${f.u||''}</span>${f.list?`<datalist id="dl-${id}">${f.list.map(x=>`<option value="${x}"></option>`).join('')}</datalist>`:''}</div>`;
 }
 $('#form').innerHTML=h;
}

function run(){
 const m=mod(),R=vals[m.id],V={},bad=[];
 for(const f of m.fields){
  if(!f.k) continue;
  if(f.t==='rows'){
   V[f.k]=parseRows(R[f.k]).map((r,i)=>{
    const o={n:r.n.trim(),k:r.k,d:r.d,a:0,b:0,c:0};for(const [c] of CTP[r.k]) o[c]=parseFloat(r[c].replace(/,/g,''));
    const ok=rowOk(o);let rb=false;
    for(const [c] of CTP[r.k]){const g=Number.isFinite(o[c])&&ok[c];const el=document.getElementById(`ct-${i}-${c}`);if(el) el.setAttribute('aria-invalid',String(!g));if(!g) rb=true;}
    const te=document.getElementById(`ct-${i}-t`);if(te) te.textContent=rb?'':`= ${nf(rowT(o),2)} s`;
    if(rb) bad.push(`${i+1}번 동작`);return o;});
   continue;
  }
  if(f.opt){V[f.k]=R[f.k];continue;}
  const x=parseFloat(String(R[f.k]).replace(/,/g,'')),ok=Number.isFinite(x)&&(f.min==null||x>=f.min)&&(f.max==null||x<=f.max);
  V[f.k]=x;
  const el=document.getElementById(`f-${m.id}-${f.k}`);if(el) el.setAttribute('aria-invalid',String(!ok));
  if(!ok&&(!f.show||f.show(R))) bad.push(f.l);
 }
 let r;
 if(bad.length) r={err:`입력값을 확인하세요: ${bad.join(', ')}`};
 else{try{r=m.calc(V);}catch(e){r={err:'계산할 수 없는 조합입니다. 입력값을 확인하세요.'};}}
 if(!r.err&&!r.meters.every(x=>Number.isFinite(x.u))) r={err:'계산 결과가 유효하지 않습니다. 입력값을 확인하세요.'};
 paintOut(m,R,r);
}

function paintOut(m,R,r){
 last=null;
 if(r.err){
  $('#hero').innerHTML=`<div class="lb">${m.name}</div><div class="row"><span class="big">—</span></div><p class="err">${esc(r.err)}</p>`;
  for(const s of ['#meters','#kv','#sheet']) $(s).innerHTML='';
  $('#safe').hidden=true;fig.hidden=true;$('#xfer').hidden=true;chart=null;return;
 }
 let lv=r.meters.reduce((a,x)=>ORD.indexOf(lvOf(x))>ORD.indexOf(a)?lvOf(x):a,'ok');
 for(const f of r.flags||[]) if(ORD.indexOf(f.l)>ORD.indexOf(lv)) lv=f.l;
 const gov=r.meters.reduce((a,x)=>x.u>a.u?x:a);
 $('#hero').innerHTML=`<div class="lb">${esc(r.main.l)}</div><div class="row"><span class="big">${esc(r.main.v)}<small>${esc(r.main.u)}</small></span><span class="vd ${lv}">${LV[lv]}</span>${r.meters.length>1?`<span class="gov">지배 조건: ${esc(gov.l)} ${nf(gov.u*100,0)}%</span>`:''}</div><p class="sub">${esc(r.main.s)}</p>`;
 $('#meters').innerHTML=`<h3>여유 검토 (허용값 대비 사용률)</h3>`+r.meters.map(x=>`<div class="mt" data-c="${lvOf(x)}"><span>${esc(x.l)}</span><span class="bar"><i data-w="${Math.min(Math.max(x.u,0),1)*100}"></i></span><span class="val">${esc(x.t)}</span></div>`).join('');
 for(const i of $('#meters').querySelectorAll('i[data-w]')) i.style.width=i.dataset.w+'%';
 $('#kv').innerHTML=r.kv.map(([a,b])=>`<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('');
 $('#safe').innerHTML=r.safe?`<b>안전</b>${esc(r.safe)}`:'';$('#safe').hidden=!r.safe;
 $('#sheet').innerHTML=`<h3>계산 근거</h3><ol>${r.steps.map(s=>`<li>${esc(s)}</li>`).join('')}</ol>`+(r.flags&&r.flags.length?`<ul class="flags">${r.flags.map(f=>`<li data-c="${f.l==='info'?'dim':f.l}">${esc(f.t)}</li>`).join('')}</ul>`:'');
 chart=r.chart||null;fig.hidden=!chart;
 if(chart){fig.style.height=chart.type==='ct'?`${Math.max(190,chart.rows.length*26+68)}px`:'';svg.setAttribute('aria-label',chart.type==='ct'?'C/T 타임 차트':chart.type==='beam'?'처짐 형상 (과장 표시)':'속도와 토크 선도');}
 document.querySelectorAll('#form .rw').forEach(el=>el.classList.toggle('crit',!!(chart&&chart.type==='ct'&&chart.rows[+el.dataset.i]&&chart.rows[+el.dataset.i].c)));
 draw();
 const xb=$('#xfer');xb.hidden=!r.xfer;
 if(r.xfer){xb.textContent=r.xfer.l;xb.onclick=()=>{const t=r.xfer.to;Object.assign(vals[t],Object.fromEntries(Object.entries(r.xfer.v).map(([k,v])=>[k,String(v)])));store.set('v.'+t,vals[t]);go(t);say(r.xfer.msg||'평균 축하중, 리드, 스트로크, 왕복 횟수를 보냈습니다.');};}
 last={m,R,r,lv};
}

function sheetText(){
 if(!last) return '';
 const {m,R,r,lv}=last,out=[`■ ${m.name} 계산서 (${ts()})`,'','[입력]'];
 for(const f of m.fields){if(!f.k||(f.show&&!f.show(R)))continue;if(f.t==='rows'){out.push(`- 동작 순서: ${parseRows(R[f.k]).length}개 (계산 근거 참조)`);continue;}out.push(`- ${f.l}: ${f.opt?f.opt.find(o=>o[0]===R[f.k])[1]:R[f.k]+(f.u?' '+f.u:'')}`);}
 out.push('','[결과]',`${r.main.l}: ${r.main.v} ${r.main.u} (${r.main.s})`,...r.kv.map(([a,b])=>`${a}: ${b}`),...r.meters.map(x=>`${x.l}: ${x.t} (사용률 ${nf(x.u*100,0)}%)`),`판정: ${LV[lv]}`,'','[계산 근거]',...r.steps.map((s,i)=>`${i+1}. ${s}`),...(r.flags||[]).map(f=>`※ ${f.t}`));
 if(r.safe) out.push(`[안전] ${r.safe}`);
 out.push('','단위 SI, 괄호는 kgf, g = 9.80665 m/s²');
 return out.join('\n');
}

$('#tabs').addEventListener('click',e=>{const b=e.target.closest('button');if(b) go(b.dataset.id);});
$('#tabsel').addEventListener('change',e=>go(e.target.value));
const CTDEF={t:{a:'1',b:'',c:''},cyl:{a:'50',b:'100',c:'0.1'},srv:{a:'300',b:'300',c:'2'}};
const rowsKey=()=>(mod().fields.find(f=>f.t==='rows')||{}).k;
function rowsSet(rows,rerender,focusId){const k=rowsKey();vals[cur][k]=JSON.stringify(rows);store.set('v.'+cur,vals[cur]);undo=null;$('#undo').hidden=true;if(rerender){form();const el=focusId&&document.getElementById(focusId);if(el) el.focus();}run();}
$('#form').addEventListener('input',e=>{
 const t=e.target;if(t.dataset.r==null) return;
 const k=rowsKey();if(!k) return;const rows=parseRows(vals[cur][k]),i=+t.dataset.r,c=t.dataset.c;if(!rows[i]) return;
 rows[i][c]=t.value;
 if(c==='k') Object.assign(rows[i],CTDEF[t.value]||CTDEF.t);
 rowsSet(rows,t.tagName==='SELECT',t.id);
});
$('#form').addEventListener('click',e=>{
 const b=e.target.closest('[data-act]');if(!b) return;
 const k=rowsKey();if(!k) return;const rows=parseRows(vals[cur][k]);
 if(b.dataset.act==='add'){if(rows.length>=30){say('동작은 30개까지 넣을 수 있습니다.');return;}rows.push({n:'',k:'t',a:'1',b:'',c:'',d:'p'});rowsSet(rows,true,`ct-${rows.length-1}-n`);return;}
 if(b.dataset.act==='del'){const i=+b.dataset.i;if(rows.length<=1){say('동작이 하나는 있어야 합니다.');return;}
  rows.splice(i,1);rows.forEach((r,j)=>{const m=/^([as])(\d+)$/.exec(r.d);if(!m) return;const N=+m[2]-1;if(N===i) r.d='p';else if(N>i) r.d=m[1]+N;if(j===0) r.d='p';});
  rowsSet(rows,true,`ct-${Math.min(i,rows.length-1)}-n`);say(`${i+1}번 동작을 지웠습니다.`);}
});
$('#form').addEventListener('input',e=>{
 const k=e.target.dataset.k;if(!k) return;
 vals[cur][k]=e.target.value;store.set('v.'+cur,vals[cur]);undo=null;$('#undo').hidden=true;
 if(e.target.tagName==='SELECT'){const id=e.target.id;form();const el=document.getElementById(id);if(el) el.focus();}
 run();
});
$('#form').addEventListener('keydown',e=>{
 const t=e.target;if(e.key!=='Enter'||e.isComposing||t.tagName!=='INPUT'||t.hasAttribute('list')) return;
 e.preventDefault();
 const ins=[...$('#form').querySelectorAll('input')].filter(x=>x.offsetParent),n=ins[ins.indexOf(t)+1];
 if(n){n.focus();n.select();}else t.blur();
});
$('#copy').onclick=async()=>{
 const t=sheetText();if(!t) return;
 try{await navigator.clipboard.writeText(t);say('계산서를 복사했습니다. 엑셀이나 문서에 붙여 넣으세요.');}
 catch(e){const s=getSelection(),g=document.createRange();g.selectNodeContents($('#sheet'));s.removeAllRanges();s.addRange(g);say(matchMedia('(pointer:coarse)').matches?'복사가 막혀 계산 근거를 선택해 두었습니다. 선택 부분을 길게 눌러 복사하세요.':'복사가 막혀 계산 근거를 선택해 두었습니다. Ctrl+C로 복사하세요.');}
};
$('#reset').onclick=()=>{undo={id:cur,v:{...vals[cur]}};vals[cur]=def(mod());store.set('v.'+cur,vals[cur]);form();run();$('#undo').hidden=false;say('예시값으로 되돌렸습니다.');};
$('#undo').onclick=()=>{if(!undo) return;vals[undo.id]=undo.v;store.set('v.'+undo.id,undo.v);undo=null;$('#undo').hidden=true;form();run();say('입력값을 복원했습니다.');};

/* 웹 버전: TXT 저장은 브라우저 다운로드로, '앱으로 설치' 단추(크롬·엣지·안드로이드), 오프라인 사본(sw.js) */
$('#save').hidden=false;
$('#save').onclick=()=>{
 const t=sheetText();if(!t) return;
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob(['﻿'+t],{type:'text/plain;charset=utf-8'}));
 a.download=`설계계산서_${mod().tab}_${fnStamp()}.txt`;
 document.body.appendChild(a);a.click();
 setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1500);
 say('TXT 파일로 저장했습니다. 다운로드 폴더를 확인하세요.');
};
const app=$('#app');
let inst=null;
const standalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const paintInst=()=>{
 app.innerHTML=inst&&!standalone()?'<button class="btn pri" id="inst" type="button">앱으로 설치</button>':'';
 const b=$('#inst');if(!b) return;
 b.onclick=async()=>{
  const ev=inst;inst=null;paintInst();
  try{ev.prompt();const r=await ev.userChoice;say(r&&r.outcome==='accepted'?'설치했습니다. 바탕화면이나 시작 메뉴의 "설계 계산기"로 여세요.':'설치를 취소했습니다.');}
  catch(e){say('지금은 설치할 수 없습니다. 브라우저 메뉴의 "앱 설치"를 쓰세요.');}
 };
};
addEventListener('beforeinstallprompt',e=>{e.preventDefault();inst=e;paintInst();});
addEventListener('appinstalled',()=>{inst=null;paintInst();});
if('serviceWorker' in navigator&&isSecureContext) navigator.serviceWorker.register('sw.js').catch(()=>{});
tabs();form();run();
}
