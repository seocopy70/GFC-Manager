/*
 * GFC Manager 2.0 financial calculation engine.
 * Source: legacy GFC app.js GfcAdvancedEngine, extracted without changing formulas.
 * Integration status: NOT YET WIRED / NOT YET REGRESSION-TESTED.
 * Do not modify formulas until legacy-vs-GFC2 fixture comparisons pass.
 */
(function (global) {
  "use strict";
  window.GfcAdvancedEngine = class GfcAdvancedEngine {
  static calculateTenureMonth(joinDateStr, targetDate = new Date()) {
    if (!joinDateStr) return 1;
    const [jYear, jMonth] = joinDateStr.split('-').map(Number);
    const tYear = targetDate.getFullYear();
    const tMonth = targetDate.getMonth() + 1;
    
    const diffMonths = (tYear - jYear) * 12 + (tMonth - jMonth) + 1;
    return Math.max(1, diffMonths);
  }

  // 두 날짜 사이의 개월 수 차이 (a가 b보다 이전이면 음수)
  static monthDiff(a, b) {
    return (a.getFullYear() - b.getFullYear()) * 12 + (a.getMonth() - b.getMonth());
  }

  // 첫 계약 시작월(또는 등록일) 중 가장 이른 달을 반환. 데이터가 없으면 오늘.
  static getEarliestRelevantMonth(contracts, joinDateStr) {
    const today = new Date();
    let earliest = new Date(today.getFullYear(), today.getMonth(), 1);

    if (joinDateStr) {
      const [jY, jM] = joinDateStr.split('-').map(Number);
      if (jY && jM) {
        const joinDate = new Date(jY, jM - 1, 1);
        if (joinDate < earliest) earliest = joinDate;
      }
    }

    (contracts || []).forEach(c => {
      if (!c.startDate) return;
      const d = new Date(c.startDate);
      const monthStart = new Date(d.getFullYear(), d.getMonth(), 1);
      if (monthStart < earliest) earliest = monthStart;
    });

    return earliest;
  }

  // Club 등급별 기준액 (원 단위, 높은 순) — 자동 등급 추정 및 문턱효과 판정에 공용으로 사용
  static CLUB_TIERS = [
    { key: 'club_350', name: '프레스티지 명인(명인P)', threshold: 3500000 },
    { key: 'club_230', name: '명인 Club', threshold: 2300000 },
    { key: 'club_150', name: '150만 Club', threshold: 1500000 },
    { key: 'club_100', name: '100만 Club', threshold: 1000000 },
    { key: 'club_70', name: '70만 Club', threshold: 700000 },
    { key: 'club_50', name: '50만 Club', threshold: 500000 },
    { key: 'club_30', name: '30만 Club', threshold: 300000 }
  ];

  static getTierForTP(tp) {
    for (const t of this.CLUB_TIERS) {
      if (tp >= t.threshold) return t;
    }
    return { key: 'consultant', name: '일반 컨설턴트(무 Club)', threshold: 0 };
  }

  // 최근 N개월(기본 3개월) 평균 TP를 기준으로 Club 등급을 자동 추정.
  // 실제 심사는 분기(1,4,7,10월)마다 직전 3개월 또는 6개월 실적으로 이뤄지고 그 기준월 수도
  // 현재 등급에 따라 달라지는 등 더 복잡하지만, 이 앱에서는 매달 갱신되는 "최근 3개월 평균" 추정치로 단순화.
  static estimateClubTier(contracts, targetDate, months = 3) {
    let total = 0;
    for (let i = 0; i < months; i++) {
      const d = new Date(targetDate.getFullYear(), targetDate.getMonth() - i, 1);
      let monthTP = 0;
      (contracts || []).forEach(c => {
        const sd = new Date(c.startDate);
        if (sd.getFullYear() === d.getFullYear() && sd.getMonth() === d.getMonth()) {
          monthTP += Number(c.tp) || 0;
        }
      });
      total += monthTP;
    }
    const avgTP = total / months;
    const tier = this.getTierForTP(avgTP);
    return { avgTP: Math.round(avgTP), tierKey: tier.key, tierName: tier.name };
  }

  static getClubBonusParams(clubTierKey) {
    switch (clubTierKey) {
      case 'consultant': return { name: '일반 컨설턴트 (무 Club)', rate: 0 };
      case 'club_30': return { name: '30 만 Club', rate: 0.20 };
      case 'club_50': return { name: '50 만 Club', rate: 0.50 };
      case 'club_70': return { name: '70 만 Club', rate: 0.60 };
      case 'club_100': return { name: '100 만 Club', rate: 0.65 };
      case 'club_150': return { name: '150 만 Club', rate: 0.75 };
      case 'club_230': return { name: '명인 Club', rate: 0.90 };
      case 'club_350': default: return { name: '프레스티지 명인 (명인 P)', rate: 0.95 };
    }
  }

  static calculateSeniorPerformanceBonus(monthlyTP, clubTierKey = 'club_350') {
    let achBonus = monthlyTP >= 300000 ? monthlyTP * 2.0 : monthlyTP * 0.7;

    const clubParams = this.getClubBonusParams(clubTierKey);
    let clubBonus = monthlyTP * clubParams.rate;
    if (clubBonus > 5000000) clubBonus = 5000000;

    let myungInBonus = 0;
    if (monthlyTP > 5000000) {
      const excess = monthlyTP - 5000000;
      const rate = clubTierKey === 'club_350' ? 1.0 : (clubTierKey === 'club_230' ? 0.95 : 0);
      myungInBonus = Math.min(5000000, excess * rate);
    }

    return Math.round(achBonus + clubBonus + myungInBonus);
  }

  // 정착수수료 (1~11차월만 지급) — 신계약수수료와 동일한 환수율표(COMMISSION_CLAWBACK_TABLE) 적용 대상
  static getSettlementFee(tenureMonth, monthlyTP) {
    if (tenureMonth > 11 || monthlyTP <= 0) return 0;
    if (monthlyTP >= 700000) return 2300000;
    if (monthlyTP >= 500000) return 2100000;
    if (monthlyTP >= 300000) return 1500000;
    return 500000;
  }

  // 신인성과보너스 (1~24차월) — 별도의 전용 환수율표(NEW_PLANNER_BONUS_CLAWBACK_TABLE) 적용 대상
  static getNewPlannerPerformanceBonus(tenureMonth, monthlyTP) {
    if (tenureMonth > 24 || monthlyTP <= 0) return 0;
    let perfBonus = 0;
    if (tenureMonth <= 11) {
      if (monthlyTP >= 1000000) perfBonus = 1900000 + (monthlyTP - 1000000) * 1.5;
      else if (monthlyTP >= 700000) perfBonus = 1400000;
      else if (monthlyTP >= 500000) perfBonus = 1000000;
      else if (monthlyTP >= 400000) perfBonus = 500000;
      else if (monthlyTP >= 300000) perfBonus = 400000;
    } else {
      if (monthlyTP >= 1000000) perfBonus = 2100000 + (monthlyTP - 1000000) * 1.5;
      else if (monthlyTP >= 700000) perfBonus = 1600000;
      else if (monthlyTP >= 500000) perfBonus = 1350000;
      else if (monthlyTP >= 400000) perfBonus = 1000000;
      else if (monthlyTP >= 300000) perfBonus = 900000;
    }
    return Math.round(perfBonus);
  }

  // 정착수수료 + 신인성과보너스 합계 (지원금 총액 표시 등, 클로백이 필요 없는 곳에서 사용)
  static getNewPlannerSupport(tenureMonth, monthlyTP) {
    return this.getSettlementFee(tenureMonth, monthlyTP) + this.getNewPlannerPerformanceBonus(tenureMonth, monthlyTP);
  }

  // 계약이 특정 시점(targetDate)에 정상적으로 유지되고 있는지 판단 (해지/실효라면 해지월 이전까지만 유지로 봄)
  static isContractMaintainedAt(contract, targetDate) {
    const startDate = new Date(contract.startDate);
    const elapsedMonths = (targetDate.getFullYear() - startDate.getFullYear()) * 12 + (targetDate.getMonth() - startDate.getMonth());
    if (elapsedMonths < 0) return false;
    const status = contract.status || '정상유지';
    if (status !== '해지' && status !== '실효') return true;
    const terminationMonth = Number(contract.terminationMonth) || 6;
    return elapsedMonths < terminationMonth;
  }

  // 신인 유지보너스 (규정집 "4.신인수수료 > 신인 유지보너스"): 신인 1~11차월에 모집한 계약 중
  // 대상월 현재까지 유지 중인 계약들의 TP 합계 × 위촉 13~18차월별 지급률, 월 지급 한도 300만원
  static getRetentionBonusRate(tenureMonth) {
    if (tenureMonth === 13) return 20;
    if (tenureMonth === 14) return 30;
    if (tenureMonth >= 15 && tenureMonth <= 18) return 40;
    return 0;
  }

  static calculateRetentionBonus(contracts, joinDateStr, targetDate) {
    const tenureMonth = this.calculateTenureMonth(joinDateStr, targetDate);
    const rate = this.getRetentionBonusRate(tenureMonth);
    if (rate <= 0) return 0;

    let maintainedTP = 0;
    contracts.forEach(c => {
      const startDate = new Date(c.startDate);
      const regTenure = this.calculateTenureMonth(joinDateStr, startDate);
      if (regTenure < 1 || regTenure > 11) return; // 신인 1~11차월에 모집한 계약만 대상
      if (this.isContractMaintainedAt(c, targetDate)) {
        maintainedTP += (Number(c.tp) || 0);
      }
    });

    const bonus = maintainedTP * (rate / 100);
    return Math.min(Math.round(bonus), 3000000); // 월 지급 한도 300만원
  }

  // 신인성과보너스 회차별 환수율 (%) — 규정집 "3.신인성과보너스 > 환수기준" 표
  static NEW_PLANNER_BONUS_CLAWBACK_TABLE = {
    2: 100, 3: 95, 4: 89, 5: 84, 6: 78, 7: 73, 8: 68, 9: 62,
    10: 57, 11: 52, 12: 46, 13: 41, 14: 35, 15: 30
  };

  // 정착수수료·신인성과보너스 개별계약 환수 (구조변경): 이 두 지원금은 "그 달 신규계약 TP 합계"를
  // 기준으로 월 단위로 지급되기 때문에, 특정 계약 하나가 나중에 해지되면 그 계약이 원래 지급월의
  // 보너스에서 차지했던 TP 비중(pro-rata)만큼을 그 계약의 "귀속 보너스"로 보고, 해당 계약의 미유지
  // 회차별 환수율을 적용해 환수액을 계산한다. 정착수수료는 신계약수수료와 동일한 환수율표를,
  // 신인성과보너스는 전용 환수율표를 각각 따로 적용한다 (규정집상 서로 다른 표).
  // (regulation에 개별계약 배분 방식이 명시되어 있지 않아 TP 비례 배분으로 추정 구현)
  static calculateNewPlannerBonusClawback(contracts, joinDateStr, targetDate) {
    let totalClawback = 0;

    contracts.forEach(contract => {
      const status = contract.status || '정상유지';
      if (status !== '해지' && status !== '실효') return;

      const terminationMonth = Number(contract.terminationMonth) || 6;
      const startDate = new Date(contract.startDate);
      const elapsedAtTarget = (targetDate.getFullYear() - startDate.getFullYear()) * 12 + (targetDate.getMonth() - startDate.getMonth());
      if (elapsedAtTarget !== terminationMonth) return; // 이번 달에 해지/실효가 발생한 계약만 처리

      const terminationRound = terminationMonth + 1; // elapsedMonths(0-based) → 회차(1-based)
      const settlementClawbackRate = this.COMMISSION_CLAWBACK_TABLE[terminationRound] || 0;
      const performanceClawbackRate = this.NEW_PLANNER_BONUS_CLAWBACK_TABLE[terminationRound] || 0;
      if (settlementClawbackRate <= 0 && performanceClawbackRate <= 0) return;

      const regTenure = this.calculateTenureMonth(joinDateStr, startDate);
      if (regTenure > 24) return; // 시니어 시절 등록된 계약은 신인성과보너스 대상이 아님

      // 이 계약이 등록됐던 달의 신규계약 TP 합계를 재계산
      let regMonthTotalTP = 0;
      contracts.forEach(other => {
        const otherStart = new Date(other.startDate);
        if (otherStart.getFullYear() === startDate.getFullYear() && otherStart.getMonth() === startDate.getMonth()) {
          regMonthTotalTP += (Number(other.tp) || 0);
        }
      });
      if (regMonthTotalTP <= 0) return;

      const myShare = (Number(contract.tp) || 0) / regMonthTotalTP;
      const originalSettlement = this.getSettlementFee(regTenure, regMonthTotalTP);
      const originalPerformance = this.getNewPlannerPerformanceBonus(regTenure, regMonthTotalTP);

      totalClawback += Math.round(originalSettlement * myShare * (settlementClawbackRate / 100));
      totalClawback += Math.round(originalPerformance * myShare * (performanceClawbackRate / 100));
    });

    return totalClawback;
  }

  // 회차별 수수료 환수율 (%) — 규정집 "3.계약관련 수수료 > 신계약수수료 ①초회분 미유지時 회차별 환수율" 원문 수치
  static COMMISSION_CLAWBACK_TABLE = {
    2: 100, 3: 100, 4: 92, 5: 84, 6: 76, 7: 68, 8: 60, 9: 52,
    10: 44, 11: 36, 12: 28, 13: 21, 14: 14, 15: 7
  };

  // 계약관리 보너스 (13~60회차, 규정집 "3.계약관련 수수료 > 계약관리 보너스" 표)
  // 신계약수수료(1~15회)와 별개로 병행 지급되는 장기유지 수수료
  static getManagementBonusRate(productGroup, elapsedMonths) {
    const round = elapsedMonths + 1; // elapsedMonths(0-based) → 회차(1-based)
    if (round < 13 || round > 60) return 0;

    if (productGroup === '종신/GI 보험') {
      if (round <= 24) return 14;
      if (round <= 36) return 11;
      return 0; // 37~60회 미지급
    }
    if (productGroup === '건강/상해보험') {
      if (round <= 24) return 4;
      if (round <= 36) return 3;
      return 0; // 37~60회 미지급
    }
    // 연금/저축성보험 (금융형)
    if (round <= 24) return 11;
    if (round <= 36) return 8;
    return 3; // 37~60회 3%
  }

  // 신계약수수료(1~15회) + 계약관리보너스(13~60회)를 합산한 회차별 총 수수료율(%)
  static getCombinedCommissionRate(productGroup, elapsedMonths, feeRates) {
    let rate = 0;
    if (elapsedMonths >= 0 && elapsedMonths < 15) {
      rate += feeRates[elapsedMonths] || 0;
    }
    rate += this.getManagementBonusRate(productGroup, elapsedMonths);
    return rate;
  }

  // 1~15회차까지 발생하는 총 수수료(신계약수수료 + 13~15회 계약관리보너스)
  // 자기계약 "16회차 해지 수지분석"에서 공용으로 사용
  static calculateTotalCommissionThrough15Rounds(contract, feeRates) {
    const premium = Number(contract.premium) || 0;
    const tp = Number(contract.tp) || 0;
    let total = 0;
    for (let elapsed = 0; elapsed < 15; elapsed++) {
      const rate = this.getCombinedCommissionRate(contract.productGroup, elapsed, feeRates);
      total += tp * (rate / 100);
    }
    return total;
  }

  // 프로모션 데이터 정규화: { name, payouts:[{type,value,afterPaymentMonth}, ...] } 형태로 통일.
  // 구버전 데이터({type,value,afterPaymentMonth}가 최상위에 바로 있는 형태)도 그대로 지원한다.
  static normalizePromotions(promotions) {
    if (!Array.isArray(promotions)) return [];
    return promotions.map((p, idx) => {
      if (p && Array.isArray(p.payouts)) {
        return { name: p.name || `프로모션 ${idx + 1}`, payouts: p.payouts };
      }
      return { name: (p && p.name) || `프로모션 ${idx + 1}`, payouts: [{ type: p.type, value: p.value, afterPaymentMonth: p.afterPaymentMonth }] };
    });
  }

  // 계산에는 그룹명이 필요 없으므로, 모든 프로모션 그룹의 payouts만 하나의 배열로 평탄화
  static flattenPromotionPayouts(promotions) {
    return this.normalizePromotions(promotions).flatMap(g => g.payouts.map(p => ({ ...p, groupName: g.name })));
  }

  // 특정 계약(c)의 TP가 그 달 신규TP 합계에 더해짐으로써 늘어난 신인/시니어 지원금 증분을 계산.
  // 같은 달에 시작된 계약들을 등록 순서(createdAt)대로 정렬해 누적 TP를 쌓아가면서,
  // "먼저 등록된 계약이 이미 확보한 지원금은 그대로 유지되고, 나중에 추가된 계약은
  //  그로 인해 새로 늘어난 한계 기여분만 가져가도록" 배분한다.
  // (예전 방식은 "나를 뺀 나머지 TP"와 단순 비교했는데, 두 계약이 같은 문턱값 구간을 나눠 가지면
  //  먼저 등록된 계약 쪽 지원금이 거꾸로 줄어드는 등 배분이 꼬이는 문제가 있었음.
  //  이 방식은 항상 각 계약의 몫을 합치면 정확히 전체 지원금과 일치한다.)
  static calculateAttributedTPBonus(contract, allContracts, joinDateStr, clubKey) {
    const startDate = new Date(contract.startDate);
    const tenureMonth = this.calculateTenureMonth(joinDateStr, startDate);
    const myTP = Number(contract.tp) || 0;
    if (myTP <= 0) return 0;

    const sameMonthContracts = (allContracts || [])
      .filter(c => {
        const d = new Date(c.startDate);
        return d.getFullYear() === startDate.getFullYear() && d.getMonth() === startDate.getMonth();
      })
      .sort((a, b) => {
        const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        if (ta !== tb) return ta - tb;
        return String(a.id).localeCompare(String(b.id));
      });

    const calcBonus = (tp) => {
      if (tp <= 0) return 0;
      return tenureMonth <= 24
        ? this.getNewPlannerSupport(tenureMonth, tp)
        : this.calculateSeniorPerformanceBonus(tp, clubKey);
    };

    let cumulativeTP = 0;
    let bonusBefore = 0;
    let bonusAfter = 0;
    for (const c of sameMonthContracts) {
      const tp = Number(c.tp) || 0;
      const before = calcBonus(cumulativeTP);
      cumulativeTP += tp;
      const after = calcBonus(cumulativeTP);
      if (c.id === contract.id) {
        bonusBefore = before;
        bonusAfter = after;
        break;
      }
    }

    return Math.max(0, bonusAfter - bonusBefore);
  }

  // 16회차 해지(=15회 납입 후 해지, 25차월 미도달) 시나리오 전용: 그때까지 지급된
  // '건강상해보너스' 프로모션 전액에 70% 환수를 적용한 금액을 계산
  // 16회차 해지(=15회 납입 후 해지) 시나리오 전용. 건강상해 건수 보너스의 공식 환수율표(14~25회차)에서
  // 16회차 미유지에 해당하는 값(70%)을 그대로 사용 — calculateMonthlySchedule의 HEALTH_BONUS_CLAWBACK_TABLE과 동일 출처.
  static calculateHealthBonusClawback(contract, uptoRound = 15) {
    const premium = Number(contract.premium) || 0;
    let total = 0;
    this.flattenPromotionPayouts(contract.promotions).forEach(p => {
      if ((p.groupName || '').trim() !== '건강상해보너스') return;
      const round = Number(p.afterPaymentMonth) || 1;
      if (round <= uptoRound) {
        const val = Number(p.value) || 0;
        total += (p.type === 'percent' ? premium * (val / 100) : val);
      }
    });
    return Math.round(total * 0.70);
  }

  // '건강상해보너스' 이외의 모든 프로모션(상품프로모션/지점지원금/직접입력 등) 공통 환수 규칙:
  // 프로모션 명칭과 무관하게, 지급 시기(afterPaymentMonth)가 13회차 이후이고 25회차 이전에 해지되면
  // 그때까지 지급된 해당 프로모션 금액의 70%를 일괄 환수한다. (건강상해보너스는 자체 14~25회 환수율표를 그대로 유지)
  static calculateGeneralPromoClawback(contract, uptoRound = 15) {
    const terminationRound = uptoRound + 1; // uptoRound까지 납입 후 해지 = 해지(미유지) 회차
    if (terminationRound >= 25) return 0; // 25회차 이후 해지는 이 규칙 대상 아님
    const premium = Number(contract.premium) || 0;
    let total = 0;
    this.flattenPromotionPayouts(contract.promotions).forEach(p => {
      if ((p.groupName || '').trim() === '건강상해보너스') return; // 건강상해보너스는 전용 규칙 사용, 중복 환수 방지
      const round = Number(p.afterPaymentMonth) || 1;
      if (round >= 13 && round <= uptoRound) {
        const val = Number(p.value) || 0;
        total += (p.type === 'percent' ? premium * (val / 100) : val);
      }
    });
    return Math.round(total * 0.70);
  }

  // 자기계약 등록/수정 시 "16회차 해지를 전제로 이 계약을 하는 게 유리한가"를 판단.
  // 계약 자체의 손익(수수료+프로모션-지출+해약환급금-환수)뿐 아니라, 이 계약의 TP가 그 달 다른
  // 계약들과 합쳐지면서 신인/시니어 지원금이 얼마나 더 늘어나는지(문턱효과)까지 함께 반영한다.
  // candidate.id가 allContracts 안에 이미 있으면(수정 중인 기존 계약) 자기 자신은 제외하고 계산.
  static evaluateSelfContractDecision(candidateRaw, allContracts, joinDateStr, clubKey) {
    const startDate = new Date(candidateRaw.startDate);
    if (!candidateRaw.startDate || isNaN(startDate.getTime())) return null;

    const premium = Number(candidateRaw.premium) || 0;
    const tp = Number(candidateRaw.tp) || 0;
    if (premium <= 0 || tp <= 0) return null;

    // 이 계약이 아직 등록 전(신규)이라면, TP 문턱효과 계산에서 항상 "마지막에 추가된 계약"으로
    // 취급되도록 최신 시각을 부여한다 (그래야 기존 계약들이 이미 확보한 몫을 가로채지 않음).
    const candidate = { ...candidateRaw, createdAt: candidateRaw.createdAt || new Date().toISOString() };
    const others = (allContracts || []).filter(c => c.id !== candidate.id);

    const isSenior = this.calculateTenureMonth(joinDateStr, startDate) > 24;
    const surrender16 = Number(candidate.surrenderValue16) || 0;

    const feeRates = this.getFeeSchedule(candidate.productGroup, isSenior);
    const totalComm = this.calculateTotalCommissionThrough15Rounds(candidate, feeRates);
    const totalPromoCalc = this.flattenPromotionPayouts(candidate.promotions).reduce((sum, p) => {
      const val = Number(p.value) || 0;
      return sum + (p.type === 'percent' ? premium * (val / 100) : val);
    }, 0);
    const totalGross = totalComm + totalPromoCalc;
    const totalIncomeNet = totalGross * (1 - 0.008);
    const totalExpense15 = premium * 15;
    const tpBonusDiff = this.calculateAttributedTPBonus(candidate, [...others, candidate], joinDateStr, clubKey);
    const healthBonusClawback = this.calculateHealthBonusClawback(candidate, 15);
    const generalPromoClawback = this.calculateGeneralPromoClawback(candidate, 15);
    const netProfitAt16 = totalIncomeNet + surrender16 - totalExpense15 + tpBonusDiff - healthBonusClawback - generalPromoClawback;

    // TP 문턱효과: 이 계약을 제외/포함했을 때 그 달 신인/시니어 지원금 비교 (판단 근거 표시용)
    let otherTP = 0;
    others.forEach(c => {
      const d = new Date(c.startDate);
      if (d.getFullYear() === startDate.getFullYear() && d.getMonth() === startDate.getMonth()) {
        otherTP += (Number(c.tp) || 0);
      }
    });
    const tenureMonth = this.calculateTenureMonth(joinDateStr, startDate);
    const bonusWithout = tenureMonth <= 24 ? this.getNewPlannerSupport(tenureMonth, otherTP) : this.calculateSeniorPerformanceBonus(otherTP, clubKey);
    const bonusWith = tenureMonth <= 24 ? this.getNewPlannerSupport(tenureMonth, otherTP + tp) : this.calculateSeniorPerformanceBonus(otherTP + tp, clubKey);

    // 30만 TP는 GFC 활동 유지의 최소 기준선이자, 연속 3개월 미달 시 업적분/성과보너스 자체가 끊기는
    // 문턱값이라 단순 금액 이상의 의미가 있음. 이 계약이 없으면 이번 달 30만에 못 미치는지 확인.
    const monthTP = otherTP + tp;
    const essentialFor30 = otherTP < 300000 && monthTP >= 300000;
    const stillBelow30 = monthTP < 300000;

    // 이 계약으로 새로 넘어서는 Club 등급 문턱(들)을 확인 — 단순 지원금 액수뿐 아니라
    // Club 등급 자체를 유지/승급하는 데 필요한 계약인지 판단하기 위함
    const crossedTiers = this.CLUB_TIERS.filter(t => otherTP < t.threshold && monthTP >= t.threshold).map(t => t.name);
    const currentClubThreshold = (this.CLUB_TIERS.find(t => t.key === clubKey) || {}).threshold || 0;
    const essentialForCurrentClub = currentClubThreshold > 0 && otherTP < currentClubThreshold && monthTP >= currentClubThreshold;

    return {
      netProfitAt16: Math.round(netProfitAt16),
      totalIncomeNet: Math.round(totalIncomeNet),
      totalExpense15,
      surrender16,
      tpBonusDiff: Math.round(tpBonusDiff),
      healthBonusClawback,
      generalPromoClawback,
      otherTP,
      monthTP,
      bonusWithout: Math.round(bonusWithout),
      bonusWith: Math.round(bonusWith),
      essentialFor30,
      stillBelow30,
      crossedTiers,
      essentialForCurrentClub,
      verdict: netProfitAt16 >= 0 ? 'good' : 'bad'
    };
  }

  static getFeeSchedule(productGroup, isSenior = false) {
    if (!isSenior) {
      if (productGroup === '종신/GI 보험') return [112, 8,8,8,8,8,8,8,8,8,8,8, 20,20, 12];
      if (productGroup === '건강/상해보험') return [200, 0,0,0,0,0,0,0,0,0,0,0, 20,20, 12];
      return [102, 8,8,8,8,8,8,8,8,8,8,8, 20,20, 12];
    } else {
      if (productGroup === '연금/저축성보험') return [110, 10,10,10,10,10,10,10,10,10,10,10, 10,10, 2];
      return [230, 0,0,0,0,0,0,0,0,0,0,0, 10,10, 2];
    }
  }

  static calculateMonthlySchedule(contract, horizonMonths = 24, joinDateStr = '2025-01', baseDate = null) {
    const schedule = [];
    const startDate = new Date(contract.startDate);
    const rangeStart = baseDate instanceof Date ? baseDate : new Date();

    const premium = Number(contract.premium) || 0;
    const tp = Number(contract.tp) || 0;
    // 신인/시니어 수수료 구조는 "계약 체결 시점"의 위촉차월 기준으로 고정된다.
    // (오늘 날짜나 예측 대상월 기준으로 계산하면, 실제로는 신인 구조로 체결된 과거 계약이
    //  플래너가 25차월을 넘긴 뒤에는 시니어 구조로 잘못 표시되는 오류가 생김)
    const isSenior = this.calculateTenureMonth(joinDateStr, startDate) > 24;
    const feeRates = this.getFeeSchedule(contract.productGroup, isSenior);
    const promotionPayouts = this.flattenPromotionPayouts(contract.promotions);
    const status = contract.status || '정상유지';
    const terminationMonth = Number(contract.terminationMonth) || 6;

    for (let m = 0; m < horizonMonths; m++) {
      const monthDate = new Date(rangeStart.getFullYear(), rangeStart.getMonth() + m, 1);
      const elapsedMonths = (monthDate.getFullYear() - startDate.getFullYear()) * 12 + (monthDate.getMonth() - startDate.getMonth());
      
      let commissionIncome = 0;
      let promoIncome = 0;
      let premiumExpense = 0;
      let clawbackAmount = 0;

      const isTerminatedBeforeThisMonth = (status === '해지' || status === '실효') && (elapsedMonths >= terminationMonth);
      const isTerminatedThisMonth = (status === '해지' || status === '실효') && (elapsedMonths === terminationMonth);

      // 수수료는 "납입 시점"이 아니라 "납입 다음 달"에 지급된다 (규정집 프로모션 문구 "N회차 납입 후 익월 지급"과 동일한 원리).
      // 그래서 계약 시작월(elapsedMonths=0)에는 아직 지급될 수수료가 없고, 실제로는 1회차 납입분 수수료가
      // 다음 달(elapsedMonths=1)에 들어온다. incomeRoundIndex는 "이번 달에 지급되는 수수료가 몇 회차 납입분인지"를
      // feeRates 배열 인덱스(0-based)로 나타낸다.
      const incomeRoundIndex = elapsedMonths - 1;
      // 이번 달에 지급되는 수수료의 원천이 된 납입회차(incomeRoundIndex)가 실제로 해지 전에 납입되었는지 확인
      const incomeRoundWasNotPaid = (status === '해지' || status === '실효') && (incomeRoundIndex >= terminationMonth);

      if (incomeRoundIndex >= 0 && !incomeRoundWasNotPaid) {
        const rate = this.getCombinedCommissionRate(contract.productGroup, incomeRoundIndex, feeRates);
        commissionIncome = tp * (rate / 100);
      }

      // 프로모션도 "N회차 납입 후 익월 지급"이므로, 지급월(targetDepositMonth) 시점이 아니라 그 프로모션의
      // 근거가 된 납입회차(targetDepositMonth-1)가 실제로 해지 전에 납입되었는지로 게이팅해야 정확하다.
      // (기존엔 지급월 자체가 해지월 이후인지만 봐서, "해지 직전 회차 납입 후 익월 지급"인 프로모션이
      //  지급월이 하필 해지월과 같거나 그 이후로 계산되면 정상 지급분까지 누락되는 경우가 있었음)
      promotionPayouts.forEach(promo => {
        const targetDepositMonth = Number(promo.afterPaymentMonth) || 1;
        if (elapsedMonths === targetDepositMonth) {
          const promoPaymentRoundIndex = targetDepositMonth - 1;
          const promoRoundWasNotPaid = (status === '해지' || status === '실효') && (promoPaymentRoundIndex >= terminationMonth);
          if (!promoRoundWasNotPaid) {
            let pVal = Number(promo.value) || 0;
            let earnedPromo = promo.type === 'percent' ? premium * (pVal / 100) : pVal;
            promoIncome += earnedPromo;
          }
        }
      });

      // 건강상해 건수 보너스(=프로모션명 '건강상해보너스') 전용 환수율표 (14~25회차, 규정집 원문)
      const HEALTH_BONUS_CLAWBACK_TABLE = {
        14: 100, 15: 100, 16: 70, 17: 65, 18: 60, 19: 55,
        20: 50, 21: 45, 22: 40, 23: 35, 24: 30, 25: 30
      };

      if (isTerminatedThisMonth) {
        // (1) 프로모션 환수: '건강상해보너스'라는 이름의 프로모션에 한해, 25회 이내 미유지 시
        //     미유지회차(14~25회)별 환수율 적용 (건강상해 건수 보너스 전용 표, 신계약수수료 표와 다름)
        const healthClawbackRound = terminationMonth + 1;
        const healthClawbackRate = HEALTH_BONUS_CLAWBACK_TABLE[healthClawbackRound] || 0;
        if (healthClawbackRate > 0) {
          let totalPromoReceived = 0;
          promotionPayouts.forEach(promo => {
            if ((promo.groupName || '').trim() !== '건강상해보너스') return;
            const targetDepositMonth = Number(promo.afterPaymentMonth) || 1;
            if (targetDepositMonth <= terminationMonth) {
              let pVal = Number(promo.value) || 0;
              totalPromoReceived += (promo.type === 'percent' ? premium * (pVal / 100) : pVal);
            }
          });
          clawbackAmount += Math.round(totalPromoReceived * (healthClawbackRate / 100));
        }

        // (2) 신계약수수료 환수: "초회분"에만 회차별 환수율 적용 (이미 지급된 분급분·계약관리보너스는 환수 대상 아님 — 규정집 원문)
        const terminationRound = terminationMonth + 1; // elapsedMonths(0-based) → 회차(1-based)
        const clawbackRate = this.COMMISSION_CLAWBACK_TABLE[terminationRound] || 0;
        if (clawbackRate > 0) {
          const firstRoundRate = feeRates[0] || 0; // 초회분 요율만 (예: 종신/GI 112%, 건강상해 200%, 금융형 102%)
          const firstRoundCommission = tp * (firstRoundRate / 100);
          clawbackAmount += Math.round(firstRoundCommission * (clawbackRate / 100));
        }

        // (3) 그 외 프로모션(상품프로모션·지점지원금·직접입력 등) 공통 환수: 프로모션 명칭과 무관하게
        //     지급 회차가 13회차 이후이고 25회차 이전 해지 시, 그때까지 지급된 금액의 70%를 일괄 환수
        //     (건강상해보너스는 위 (1)의 전용 환수율표를 그대로 사용하므로 여기서는 제외해 중복 환수 방지)
        if (terminationRound < 25) {
          let totalGeneralPromoReceived = 0;
          promotionPayouts.forEach(promo => {
            if ((promo.groupName || '').trim() === '건강상해보너스') return;
            const targetDepositMonth = Number(promo.afterPaymentMonth) || 1;
            if (targetDepositMonth >= 13 && targetDepositMonth <= terminationMonth) {
              let pVal = Number(promo.value) || 0;
              totalGeneralPromoReceived += (promo.type === 'percent' ? premium * (pVal / 100) : pVal);
            }
          });
          clawbackAmount += Math.round(totalGeneralPromoReceived * 0.70);
        }
      }

      if (contract.contractType === '자기계약' && !isTerminatedBeforeThisMonth) {
        const paymentYears = Number(contract.paymentYears) || 20;
        const paymentMonths = paymentYears * 12;
        if (elapsedMonths >= 0 && elapsedMonths < paymentMonths) {
          premiumExpense = premium;
        }
      }

      const totalGrossIncome = commissionIncome + promoIncome - clawbackAmount;
      // 고용보험료 공제(0.8%)는 월 보수 80만원 이상일 때만 적용
      const employmentInsDeduction = totalGrossIncome >= 800000 ? Math.round(totalGrossIncome * 0.008) : 0;
      const netIncome = totalGrossIncome - employmentInsDeduction;

      schedule.push({
        monthIndex: m,
        monthLabel: `${monthDate.getFullYear()}.${String(monthDate.getMonth() + 1).padStart(2, '0')}`,
        commissionIncome: Math.round(commissionIncome),
        promoIncome: Math.round(promoIncome),
        clawbackAmount: Math.round(clawbackAmount),
        totalGrossIncome: Math.round(totalGrossIncome),
        employmentInsDeduction,
        netIncome: Math.round(netIncome),
        premiumExpense: Math.round(premiumExpense),
        netProfit: Math.round(netIncome - premiumExpense),
        contractType: contract.contractType
      });
    }

    return schedule;
  }

  static calculateAggregatedCashflow(contracts, horizonMonths = 24, joinDateStr = '2025-01', clubKey = 'club_350', onlySelf = false, baseDate = null) {
    const rangeStart = baseDate instanceof Date ? baseDate : new Date();
    const result = Array.from({ length: horizonMonths }, (_, m) => {
      const targetDate = new Date(rangeStart.getFullYear(), rangeStart.getMonth() + m, 1);
      // 신인/시니어 지원금(정착수수료·성과보너스·업적분·클럽분 등)도 계약 수수료와 동일하게
      // "이번 달 실적"이 아니라 "지난 달 실적"을 기준으로 이번 달에 지급된다 (익월 지급 원칙).
      // 그래서 계약이 막 시작된 바로 그 달에는 그 계약의 TP가 아직 지원금에 반영되지 않아야 하고,
      // 다음 달 지원금 계산에 반영되어야 한다.
      const productionDate = new Date(targetDate.getFullYear(), targetDate.getMonth() - 1, 1);

      // calculateTenureMonth는 위촉일 이전 날짜도 Math.max(1, ...) 클램프 때문에 "1차월"로 반환한다.
      // 그래서 등록월 이전(=아직 위촉 전) 시점을 그대로 넘기면 등록월 직전 달까지 "1차월"로 오인되어
      // GFC교육비(80만원) 등 신인 1차월 지원금이 등록월과 다음달 두 번 지급되는 버그가 있었다.
      // 실제 위촉일 이전이면 지원금 계산 자체를 건너뛴다.
      const [joinY, joinM] = (joinDateStr || '2025-01').split('-').map(Number);
      const productionBeforeJoin = productionDate.getFullYear() < joinY ||
        (productionDate.getFullYear() === joinY && productionDate.getMonth() < (joinM - 1));
      const productionTenureMonth = productionBeforeJoin ? 0 : this.calculateTenureMonth(joinDateStr, productionDate);

      let monthlyTP = 0;
      if (!productionBeforeJoin) {
        contracts.forEach(c => {
          if (c.status === '정상유지') {
            const startDate = new Date(c.startDate);
            const contractYear = startDate.getFullYear();
            const contractMonth = startDate.getMonth();
            const prodYear = productionDate.getFullYear();
            const prodMonth = productionDate.getMonth();

            if (contractYear === prodYear && contractMonth === prodMonth) {
              monthlyTP += (Number(c.tp) || 0);
            }
          }
        });
      }

      let plannerBonus = 0;
      if (!onlySelf && !productionBeforeJoin) {
        if (productionTenureMonth <= 24) {
          plannerBonus = this.getNewPlannerSupport(productionTenureMonth, monthlyTP);
        } else {
          plannerBonus = this.calculateSeniorPerformanceBonus(monthlyTP, clubKey);
        }
        // 신인 유지보너스 (13~18차월, 신인 1~11차월 모집계약 유지TP 기준) — 마찬가지로 전월 기준 익월 지급
        plannerBonus += this.calculateRetentionBonus(contracts, joinDateStr, productionDate);
        // 신인성과보너스 개별계약 환수 (해당월 해지/실효 계약분)
        plannerBonus -= this.calculateNewPlannerBonusClawback(contracts, joinDateStr, targetDate);
      }
      // GFC 교육비: 익월지급 지원금과 달리 등록월(위촉 1차월) 그 자체에 1회성으로 80만원 지급
      // (calculateTenureMonth는 등록월 이전도 클램프로 "1"을 반환하므로, 반드시 연/월을 직접 비교해야 함)
      if (!onlySelf && targetDate.getFullYear() === joinY && targetDate.getMonth() === (joinM - 1)) {
        plannerBonus += 800000;
      }

      return {
        monthIndex: m,
        monthLabel: `${targetDate.getFullYear()}.${String(targetDate.getMonth() + 1).padStart(2, '0')}`,
        realIncome: plannerBonus,
        selfIncome: 0,
        totalIncome: plannerBonus,
        selfExpense: 0,
        netProfit: plannerBonus
      };
    });

    contracts.forEach(contract => {
      if (onlySelf && contract.contractType !== '자기계약') return;

      const schedule = this.calculateMonthlySchedule(contract, horizonMonths, joinDateStr, rangeStart);
      schedule.forEach((item, idx) => {
        if (item.contractType === '진성계약') {
          result[idx].realIncome += item.netIncome;
        } else {
          result[idx].selfIncome += item.netIncome;
          result[idx].selfExpense += item.premiumExpense;
        }
        result[idx].totalIncome += item.netIncome;
        result[idx].netProfit += item.netProfit;
      });
    });

    return result;
  }

  // 신인(위촉 24개월 이하)은 자기계약으로 TP를 채워야 하는 구조적 이유가 있어 완화된 기준을,
  // 시니어(25개월 이상)는 이미 안정적인 수입원이 있으므로 더 보수적인 기준을 적용한다.
  // (기존 신인/시니어 수수료 구조 분기와 동일한 24개월 경계를 그대로 재사용)
  static getSafetyThresholds(joinDateStr) {
    const tenureMonths = this.calculateTenureMonth(joinDateStr);
    const isSenior = tenureMonths > 24;
    return isSenior
      ? { safeThreshold: 0.10, cautionThreshold: 0.20, isSenior: true, tenureMonths }
      : { safeThreshold: 0.15, cautionThreshold: 0.30, isSenior: false, tenureMonths };
  }

  // 안전선 판단용 수입·지출 스냅샷. 과거만 보면 이제 막 시작한 신인은 데이터가 거의 없어 편차가 크고,
  // 반대로 미래만 보면 아직 불확실한 예상치에 낙관적으로 기울 수 있다. 그래서 "최근 최대 6개월(위촉
  // 경과월만큼) + 향후 6개월(이번 달 포함)"을 함께 평균 내어 최대 12개월 롤링 윈도우로 균형을 맞춘다.
  // (renderSelfContractSafety, updateSelfVerdictPanel 공용)
  static calculateTrailingSafetySnapshot(contracts, joinDateStr, clubKey) {
    const thresholds = this.getSafetyThresholds(joinDateStr);
    const tenureMonths = thresholds.tenureMonths; // 위촉 후 경과 차월 (최소 1, 이번 달 포함)

    const FUTURE_WINDOW = 6; // 이번 달 포함 향후 6개월
    const pastMonths = Math.max(0, Math.min(6, tenureMonths - 1)); // 이번 달을 제외한 과거 개월 수
    const totalMonths = pastMonths + FUTURE_WINDOW;

    const now = new Date();
    const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const windowStart = new Date(currentMonthStart.getFullYear(), currentMonthStart.getMonth() - pastMonths, 1);

    const aggregated = this.calculateAggregatedCashflow(contracts, totalMonths, joinDateStr, clubKey, false, windowStart);
    const avgIncome = aggregated.reduce((s, d) => s + Math.max(0, d.totalIncome), 0) / totalMonths;
    const avgExpense = aggregated.reduce((s, d) => s + Math.max(0, d.selfExpense), 0) / totalMonths;
    const ratio = avgIncome > 0 ? (avgExpense / avgIncome) : (avgExpense > 0 ? 1 : 0);

    return {
      pastMonths, futureMonths: FUTURE_WINDOW, totalMonths,
      avgIncome, avgExpense, ratio,
      ...thresholds
    };
  }
}

// --- UI Controller ---
})(window);
