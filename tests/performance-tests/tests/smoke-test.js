/**
 * ============================================================================
 * SMOKE TEST (BASELINE + LOCATION OPTIMISTIC LOCKING)
 * ============================================================================
 *
 * МЕТА:
 * Базова перевірка API та оптимістичного блокування як для планів подорожей,
 * так і для локацій (Parent-level versioning через parent_version).
 * ============================================================================
 */

import { check, sleep } from 'k6';
import { SMOKE_THRESHOLDS } from '../config/endpoints.js';
import {
  checkHealth,
  createTravelPlan,
  getTravelPlan,
  addLocation,
  updateLocation,
  deleteLocation,
  updateTravelPlan,
  deleteTravelPlan,
  listTravelPlans,
  verifyPlanDeleted,
  thinkTime,
} from '../utils/api-client.js';
import {
  generateTravelPlan,
  generateLocation,
} from '../utils/data-generator.js';

export const options = {
  stages: [
    { duration: '5s', target: 2 },   // Warm-up
    { duration: '10s', target: 5 },  // Stable load
    { duration: '5s', target: 0 },   // Cool-down
  ],

  thresholds: {
    ...SMOKE_THRESHOLDS,
    'http_req_duration': ['p(95)<2000'],
    'http_req_failed{type:write}': ['rate==0'],
    'http_req_failed{type:read}': ['rate==0'],
    'api_errors': ['rate==0'],
    'checks': ['rate>0.95'],
  },

  userAgent: 'K6-SmokeTest/1.0',
};

export default function () {
  // 1. HEALTH CHECK
  const isHealthy = checkHealth();
  if (!isHealthy) {
    console.error('❌ API health check failed!');
    return;
  }

  thinkTime(0.5, 1);

  // 2. СПИСОК ПЛАНІВ
  listTravelPlans();
  thinkTime(0.5, 1);

  // 3. СТВОРЕННЯ TRAVEL PLAN (version = 1)
  const planData = generateTravelPlan();
  planData.title = 'Smoke Test Plan';

  const plan = createTravelPlan(planData);
  if (!plan) return;

  const planId = plan.id;
  let currentVersion = plan.version;
  thinkTime(0.5, 1);

  // 4. ЧИТАННЯ TRAVEL PLAN
  const retrievedPlan = getTravelPlan(planId);
  if (!retrievedPlan) {
    deleteTravelPlan(planId);
    return;
  }
  currentVersion = retrievedPlan.version;
  thinkTime(0.5, 1);

  // 5. ДОДАВАННЯ ЛОКАЦІЇ З parent_version (версія плану -> 2)
  const locationData = generateLocation(currentVersion);
  locationData.name = 'Smoke Test Location';

  const location = addLocation(planId, locationData);
  if (!location || location.conflict) {
    deleteTravelPlan(planId);
    return;
  }
  currentVersion++;
  thinkTime(0.5, 1);

  // 6. ОНОВЛЕННЯ ЛОКАЦІЇ З АКТУАЛЬНОЮ parent_version (версія плану -> 3)
  const updatedLocation = updateLocation(location.id, {
    name: 'Updated Smoke Location',
    notes: 'Updated notes',
    budget: 55.50,
    parent_version: currentVersion,
  });

  if (updatedLocation && !updatedLocation.conflict) {
    currentVersion++;
  }
  thinkTime(0.5, 1);

  // 7. ПЕРЕВІРКА OPTIMISTIC LOCKING ДЛЯ ЛОКАЦІЇ (застаріла parent_version = 1 -> 409)
  const staleConflictResult = updateLocation(location.id, {
    name: 'Stale Version Update',
    parent_version: 1,
  });

  check(staleConflictResult, {
    'stale parent_version on location returns 409 conflict': (res) => res && res.conflict === true,
  });
  thinkTime(0.5, 1);

  // 8. ВИДАЛЕННЯ ЛОКАЦІЇ З АКТУАЛЬНОЮ parent_version (версія плану -> 4)
  const locDeleted = deleteLocation(location.id, currentVersion);
  if (locDeleted) {
    currentVersion++;
  }
  thinkTime(0.5, 1);

  // 9. ОНОВЛЕННЯ TRAVEL PLAN З АКТУАЛЬНОЮ ВЕРСІЄЮ (версія плану -> 5)
  const planAfterLocOps = getTravelPlan(planId);
  const latestVersion = planAfterLocOps ? planAfterLocOps.version : currentVersion;

  const updatedPlan = updateTravelPlan(planId, {
    ...planData,
    title: 'Updated Smoke Test Plan',
    version: latestVersion,
  });

  if (!updatedPlan || updatedPlan.conflict) {
    deleteTravelPlan(planId);
    return;
  }
  thinkTime(0.5, 1);

  // 10. ВИДАЛЕННЯ TRAVEL PLAN
  const deleted = deleteTravelPlan(planId, updatedPlan.version);
  if (!deleted) return;
  thinkTime(0.5, 1);

  // 11. ПЕРЕВІРКА ВИДАЛЕННЯ (404)
  verifyPlanDeleted(planId);

  sleep(0.5);
}

export function setup() {
  console.log('='.repeat(80));
  console.log('🔥 SMOKE TEST - Baseline & Location Optimistic Locking Check');
  console.log('Target: 5 concurrent users | Endpoint: http://localhost:4567');
  console.log('='.repeat(80));
}

export function teardown() {
  console.log('='.repeat(80));
  console.log('🔥 SMOKE TEST COMPLETED');
  console.log('='.repeat(80));
}