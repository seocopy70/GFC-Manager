// Run: node gfc_manager_2/tests/financial-engine.test.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
global.window = global;
vm.runInThisContext(fs.readFileSync(require("node:path").join(__dirname,"../backend/static/js/financial-engine.js"),"utf8"));
const E = global.GfcAdvancedEngine;

assert.equal(E.calculateTenureMonth("2025-01", new Date(2025,0,1)), 1);
assert.equal(E.calculateTenureMonth("2025-01", new Date(2025,11,1)), 12);
assert.equal(E.getSettlementFee(1,300000), 1500000);
assert.equal(E.getSettlementFee(12,700000), 0);
assert.equal(E.getNewPlannerPerformanceBonus(1,500000), 1000000);
assert.equal(E.getCombinedCommissionRate("종신/GI 보험",0,E.getFeeSchedule("종신/GI 보험",false)),112);
assert.equal(E.getManagementBonusRate("종신/GI 보험",12),14);

const contract = {
  id:"fixture-1", contractType:"진성계약", status:"정상유지",
  terminationMonth:6, productGroup:"종신/GI 보험", client:"테스트",
  company:"테스트사", title:"종신", startDate:"2026-01-01",
  premium:100000, paymentYears:20, tp:100000,
  surrenderValue16:50000, promotions:[]
};
const schedule = E.calculateMonthlySchedule(contract,2,"2025-01",new Date(2026,0,1));
assert.equal(schedule[0].commissionIncome,0);
assert.equal(schedule[1].commissionIncome,112000);
assert.equal(schedule[1].employmentInsDeduction,896);
assert.equal(schedule[1].netIncome,111104);

const selfContract = {...contract,id:"fixture-self",contractType:"자기계약"};
const selfSchedule = E.calculateMonthlySchedule(selfContract,2,"2025-01",new Date(2026,0,1));
assert.equal(selfSchedule[0].premiumExpense,100000);
assert.equal(selfSchedule[0].netProfit,-100000);
assert.equal(selfSchedule[1].premiumExpense,100000);

const aggregate = E.calculateAggregatedCashflow([contract],2,"2025-01","club_350",false,new Date(2026,0,1));
assert.equal(aggregate.length,2);
assert.equal(aggregate[1].realIncome,111104);
console.log("PASS: financial engine baseline fixtures");
