/* All records below are invented for GH-20261128-20. Money is integer SGD cents. */
const demo = {
  release: "2026.11.28.7",
  asOf: "2026-11-28",
  months: ["2026-11", "2026-10"],
  people: {
    a: ["明哥", "周启明（样例）"], b: ["阿泽", "林亦泽（样例）"],
    c: ["伟哥", "陈俊伟（样例）"], d: ["哈桑", "Hassan Nabil（样例）"],
    e: ["阿杰", "杨文杰（样例）"], f: ["阿宁", "许志宁（样例）"]
  },
  sources: {
    advances: {time:"2026-11-28T09:40:00+08:00", range:"10–11 月登记 · 工资扣回月单独显示", state:"ok", complete:true},
    payroll: {time:"2026-11-28T08:55:00+08:00", range:"10–11 月工资 · 名单部分覆盖", state:"partial", complete:false},
    rates: {time:"2026-11-27T17:20:00+08:00", range:"规则历史示例", state:"stale", complete:false},
    claims: {time:"2026-11-28T09:32:00+08:00", range:"10–11 月施工 · 4 个示例工地", state:"ok", complete:true},
    invoices: {time:"2026-11-28T09:15:00+08:00", range:"10–11 月施工 · 银行回款截至 11 月 28 日", state:"failed", complete:false},
    activity: {time:"2026-11-28T09:40:00+08:00", range:"最近记录 · 3 个来源", state:"ok", complete:true}
  },
  advances: [
    {id:"示例-PAY-101", worker:"a", site:"滨海湾工程", date:"2026-11-21", amount:50000, kind:"pending", confirmed:false, payment:"转账明细，出账待核", month:null, deducted:null, open:null, note:"核对用途和出账凭证。", ref:"示例-IMG-101"},
    {id:"示例-PAY-102", worker:"a", site:"滨海湾工程", date:"2026-11-14", amount:100000, kind:"open", confirmed:true, payment:"银行出账已核", month:"2026-11", deducted:0, open:100000, note:"发薪前核对抵扣。", ref:"示例-BANK-102"},
    {id:"示例-PAY-103", worker:"b", site:"裕廊园区", date:"2026-11-19", amount:35000, kind:"pending", confirmed:true, payment:"有登记口述，凭证待核", month:null, deducted:null, open:null, note:"确认支付凭证和扣回安排。", ref:"示例-MSG-103"},
    {id:"示例-PAY-104", worker:"c", site:"樟宜配套工程", date:"2026-11-16", amount:125000, kind:"open", confirmed:true, payment:"银行出账已核", month:"2026-11", deducted:25000, open:100000, note:"已扣金额取确认的发薪记录。", ref:"示例-BANK-104"},
    {id:"示例-PAY-105", worker:"d", site:"榜鹅住宅", date:"2026-11-09", amount:60000, kind:"deducted", confirmed:true, payment:"银行出账已核", month:"2026-11", deducted:60000, open:0, note:"已核对应发薪记录。", ref:"示例-SAL-105"},
    {id:"示例-PAY-106", worker:"e", site:"裕廊园区", date:"2026-11-04", amount:20000, kind:"exempt", confirmed:true, payment:"银行出账已核", month:null, deducted:null, open:null, note:"已确认无需扣回。", ref:"示例-PAY-106"},
    {id:"示例-PAY-107", worker:"b", site:"裕廊园区", date:"2026-10-18", amount:80000, kind:"deducted", confirmed:true, payment:"银行出账已核", month:"2026-10", deducted:80000, open:0, note:"核对完成。", ref:"示例-SAL-107"}
  ],
  payroll: [
    {id:"示例-SAL-301",worker:"a",site:"滨海湾工程",month:"2026-11",gross:450000,cpf:90000,advance:100000,other:0,net:260000,due:110000,rule:"示例-RULE-01",parts:[{id:"示例-PA-301A",date:"2026-11-19",amount:100000,state:"verified"},{id:"示例-PA-301B",date:"2026-11-23",amount:50000,state:"verified"}],status:"部分发放",ref:"示例-BANK-301"},
    {id:"示例-SAL-302",worker:"b",site:"裕廊园区",month:"2026-11",gross:380000,cpf:0,advance:0,other:2000,net:378000,due:null,rule:null,parts:[{id:"示例-PA-302A",date:null,amount:240000,state:"pending"}],status:"付款证据待核",ref:"示例-SAL-302"},
    {id:"示例-SAL-303",worker:"c",site:"樟宜配套工程",month:"2026-11",gross:410000,cpf:82000,advance:25000,other:0,net:303000,due:303000,rule:null,parts:[],paidConfirmedZero:true,status:"已确认待发",ref:"示例-SAL-303"},
    {id:"示例-SAL-304",worker:"d",site:"榜鹅住宅",month:"2026-11",gross:395000,cpf:0,advance:60000,other:0,net:335000,due:0,rule:"示例-RULE-03",parts:[{id:"示例-PA-304A",date:"2026-11-20",amount:335000,state:"verified"}],status:"已发放",ref:"示例-BANK-304"},
    {id:"示例-SAL-305",worker:"e",site:"裕廊园区",month:"2026-11",gross:null,cpf:null,advance:null,other:null,net:null,due:null,rule:null,parts:[],status:"待核算",ref:"示例-CARD-305"},
    {id:"示例-SAL-306",worker:"f",site:"榜鹅住宅",month:"2026-11",gross:null,cpf:null,advance:null,other:null,net:null,due:null,rule:null,parts:[],status:"工资资料不完整",ref:"示例-CARD-306"},
    {id:"示例-SAL-307",worker:"b",site:"裕廊园区",month:"2026-10",gross:430000,cpf:0,advance:80000,other:0,net:350000,due:0,rule:null,parts:[{id:"示例-PA-307A",date:"2026-11-05",amount:350000,state:"verified"}],status:"已发放",ref:"示例-BANK-307"},
    {id:"示例-SAL-308",worker:"a",site:"滨海湾工程",month:"2026-11",gross:40000,cpf:0,advance:0,other:0,net:40000,due:40000,rule:"示例-RULE-01",parts:[],paidConfirmedZero:true,status:"已确认待发",ref:"示例-SAL-308"}
  ],
  rates: [
    {id:"示例-RULE-01",worker:"a",base:320000,ot:2200,night:2900,method:"月薪＋白班 OT，夜班按小时",start:"2026-11-01",end:null,status:"已核对"},
    {id:"示例-RULE-01A",worker:"a",base:300000,ot:2100,night:2800,method:"月薪＋白班 OT，夜班按小时",start:"2026-09-01",end:"2026-10-31",status:"已核对"},
    {id:"示例-RULE-02",worker:"b",base:280000,ot:2000,night:2800,method:"月薪＋白班 OT",start:null,end:null,status:"两端待核"},
    {id:"示例-RULE-03",worker:"d",base:null,ot:null,night:3000,method:"夜班按小时",start:"2026-11-01",end:null,status:"已核对"},
    {id:"示例-RULE-03A",worker:"d",base:null,ot:null,night:2800,method:"夜班按小时",start:"2026-09-01",end:"2026-10-31",status:"已核对"},
    {id:"示例-RULE-04",worker:"e",base:null,ot:null,night:null,method:"待核",start:null,end:null,status:"资料不全"}
  ],
  claims: [
    {id:"示例-CL-501",site:"滨海湾工程",client:"海拓建设（样例）",month:"2026-11",amount:1245000,ref:"示例-CLAIM-501",note:"请原负责人核对附件后发送。",
      stages:{cards:{state:"verified"},hours:{state:"verified"},made:{state:"verified"},sent:{state:"pending"}}},
    {id:"示例-CL-501B",site:"滨海湾工程",client:"海拓建设（样例）",month:"2026-11",amount:null,ref:"示例-SENT-501B",note:"同月独立补充请款，等待证书。",
      stages:{cards:{state:"verified"},hours:{state:"verified"},made:{state:"verified"},sent:{state:"verified",date:"2026-11-22",ref:"示例-SENT-501B"},certificate:{state:"pending"}}},
    {id:"示例-CL-502",site:"裕廊园区",client:"远达工程（样例）",month:"2026-11",amount:860000,ref:"示例-PC-502",note:"证书已核，待开票；工卡核证尚待补录。",
      stages:{cards:{state:"missing"},sent:{state:"verified",date:"2026-11-20",ref:"示例-SENT-502"},certificate:{state:"verified",date:"2026-11-26",ref:"示例-PC-502"},invoice:{state:"pending"}}},
    {id:"示例-CL-503",site:"樟宜配套工程",client:"海拓建设（样例）",month:"2026-11",amount:432000,ref:"示例-DRAFT-503",note:"草稿已存，仍待发送。",
      stages:{cards:{state:"verified"},hours:{state:"verified"},made:{state:"verified"},sent:{state:"pending",ref:"示例-DRAFT-503"}}},
    {id:"示例-CL-504",site:"榜鹅住宅",client:"嘉林发展（样例）",month:"2026-11",amount:null,ref:"示例-CARD-504",note:"待收夜班工卡。",
      stages:{cards:{state:"pending"},hours:{state:"missing"}}},
    {id:"示例-CL-505",site:"滨海湾工程",client:"海拓建设（样例）",month:"2026-10",amount:1245000,ref:"示例-INV-801",note:"已开票，待余款。",
      stages:{cards:{state:"verified"},hours:{state:"verified"},made:{state:"verified"},sent:{state:"verified",date:"2026-10-30"},certificate:{state:"verified",date:"2026-11-04"},invoice:{state:"verified"},receipt:{state:"pending"}}},
    {id:"示例-CL-506",site:"榜鹅住宅",client:"嘉林发展（样例）",month:"2026-10",amount:684000,ref:"示例-REC-803",note:"回款已核。",
      stages:{sent:{state:"verified",date:"2026-10-24"},certificate:{state:"verified",date:"2026-11-01"},invoice:{state:"verified"},receipt:{state:"verified",date:"2026-11-27"}}}
  ],
  invoices: [
    {id:"示例-INV-801",site:"滨海湾工程",client:"海拓建设（样例）",month:"2026-10",date:"2026-11-04",amount:1245000,bookPaid:0,open:1245000,due:"2026-11-19",status:"有未收"},
    {id:"示例-INV-802",site:"裕廊园区",client:"远达工程（样例）",month:"2026-10",date:"2026-11-03",amount:690000,bookPaid:300000,open:390000,due:"2026-10-26",status:"部分回款"},
    {id:"示例-INV-803",site:"榜鹅住宅",client:"嘉林发展（样例）",month:"2026-10",date:"2026-11-04",amount:684000,bookPaid:684000,open:0,due:"2026-12-03",status:"已收清"},
    {id:"示例-INV-804",site:"樟宜配套工程",client:"海拓建设（样例）",month:"2026-11",date:"2026-11-22",amount:500000,bookPaid:200000,open:300000,due:null,status:"到期待核"},
    {id:"示例-INV-805",site:"榜鹅住宅",client:"嘉林发展（样例）",month:"2026-11",date:"2026-11-25",amount:710000,bookPaid:0,open:710000,due:"2026-12-15",status:"有未收"}
  ],
  receipts: [
    {id:"示例-REC-802",site:"裕廊园区",client:"远达工程（样例）",month:"2026-10",date:"2026-11-25",amount:300000,state:"verified",unallocated:0,allocations:[{invoiceId:"示例-INV-802",amount:300000}]},
    {id:"示例-REC-803",site:"榜鹅住宅",client:"嘉林发展（样例）",month:"2026-10",date:"2026-11-27",amount:684000,state:"verified",unallocated:0,allocations:[{invoiceId:"示例-INV-803",amount:684000}]},
    {id:"示例-REC-805",site:null,client:"嘉林发展（样例）",month:null,date:"2026-11-26",amount:140000,state:"verified",unallocated:140000,allocations:[]}
  ],
  activity: [
    {title:"滨海湾工程 · 收到预支明细", date:"2026-11-28T09:40:00+08:00", route:"advances", status:"待确认", tone:"amber", detail:"示例-PAY-101"},
    {title:"榜鹅住宅 · 回款已核", date:"2026-11-27T17:05:00+08:00", route:"invoices", status:"已核", tone:"green", detail:"示例-INV-803"},
    {title:"裕廊园区 · 证书已核", date:"2026-11-26T14:20:00+08:00", route:"claims", status:"待开票", tone:"amber", detail:"示例-CL-502"}
  ]
};

if (typeof module !== "undefined") module.exports = demo;
