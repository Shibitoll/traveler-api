/**
 * ============================================================================
 * SMOKE TEST
 * ============================================================================
 * 
 * МЕТА:
 * Швидка базова перевірка що API працює і всі основні функції доступні.
 * Це попередній тест який запускається перед повноцінним навантажувальним
 * тестуванням щоб переконатися що система взагалі функціонує.
 * 
 * ХІД ВИКОНАННЯ ТЕСТУ:
 * 1. Warm-up фаза (5 секунд): Поступове збільшення до 2 користувачів
 * 2. Steady state (10 секунд): Стабільне навантаження з 5 користувачів
 * 3. Cool-down фаза (5 секунд): Зменшення навантаження
 * 
 * КОЖНА ІТЕРАЦІЯ ПЕРЕВІРЯЄ:
 * - Health check endpoint
 * - Створення travel plan
 * - Читання travel plan
 * - Додавання локації (з parent_version)
 * - Оновлення та видалення локації з перевіркою Optimistic Locking (200/204 та 409)
 * - Оновлення плану
 * - Видалення плану
 * 
 * КРИТЕРІЇ УСПІХУ:
 * - Всі endpoints відповідають в межах тайм-ауту
 * - Жодних critical errors (api_errors == 0)
 * - >90% перевірок проходять успішно
 * 
 * ============================================================================
 */

import { sleep } from 'k6';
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

// ============================================================================
// НАЛАШТУВАННЯ ТЕСТУ
// ============================================================================

export const options = {
  // Дуже помірне навантаження - лише перевірка функціональності
  stages: [
    { duration: '5s', target: 2 },   // Warm-up
    { duration: '10s', target: 5 },  // Stable load
    { duration: '5s', target: 0 },   // Cool-down
  ],

  // М'які пороги - головне щоб працювало
  thresholds: {
    ...SMOKE_THRESHOLDS,

    // Все має відповідати розумно швидко
    'http_req_duration': ['p(95)<2000'],

    // Строго для запису: жодних фейлів
    'http_req_failed{type:write}': ['rate==0'],
    // Для читання дозволяємо невелику частку через очікуваний 404 після видалення
    'http_req_failed{type:read}': ['rate<0.12'],
    // Власні помилки API не допускаються
    'api_errors': ['rate==0'],

    // Більшість перевірок мають проходити
    'checks': ['rate>0.90'],
  },

  userAgent: 'K6-SmokeTest/1.0',
};

// ============================================================================
// ОСНОВНИЙ СЦЕНАРІЙ ТЕСТУ
// ============================================================================

export default function () {
  // --------------------------------------------------
  // 1. HEALTH CHECK
  // --------------------------------------------------
  const isHealthy = checkHealth();

  if (!isHealthy) {
    console.error('❌ API health check failed!');
    return;
  }

  thinkTime(0.5, 1);

  // --------------------------------------------------
  // 2. СПИСОК ПЛАНІВ (може бути порожнім)
  // --------------------------------------------------
  listTravelPlans();

  thinkTime(0.5, 1);

  // --------------------------------------------------
  // 3. СТВОРЕННЯ TRAVEL PLAN
  // --------------------------------------------------
  const planData = generateTravelPlan();
  planData.title = 'Smoke Test Plan';

  console.debug(`📝 Creating travel plan with data: ${JSON.stringify(planData)}`);
  const plan = createTravelPlan(planData);

  if (!plan) {
    console.error('❌ Failed to create travel plan');
    return;
  }

  const planId = plan.id;
  console.debug(`✓ Created plan: ${planId}`);

  thinkTime(1, 1.5);

  // --------------------------------------------------
  // 4. ЧИТАННЯ TRAVEL PLAN
  // --------------------------------------------------
  const retrievedPlan = getTravelPlan(planId);

  if (!retrievedPlan) {
    console.error(`❌ Failed to retrieve travel plan: ${planId}`);
    deleteTravelPlan(planId);
    return;
  }

  console.debug(`✓ Retrieved plan: ${planId} (version=${retrievedPlan.version})`);

  thinkTime(1, 1.5);

  // --------------------------------------------------
  // 5. ДОДАВАННЯ ЛОКАЦІЇ (З PARENT_VERSION)
  // --------------------------------------------------
  const locationData = generateLocation();
  locationData.name = 'Smoke Test Location';
  locationData.parent_version = retrievedPlan.version;

  console.debug(`📍 Adding location to plan ${planId} with parent_version=${locationData.parent_version}`);
  const location = addLocation(planId, locationData);

  if (!location || location.conflict) {
    console.error(`❌ Failed to add location to plan ${planId}`);
    deleteTravelPlan(planId);
    return;
  }

  console.debug(`✓ Added location: ${location.id}`);

  thinkTime(1, 1.5);

  // --------------------------------------------------
  // 5.1. ОНОВЛЕННЯ ТА ВИДАЛЕННЯ ЛОКАЦІЇ (OPTIMISTIC LOCKING)
  // --------------------------------------------------
  const planAfterLocationAdd = getTravelPlan(planId);

  if (!planAfterLocationAdd) {
    console.error(`❌ Failed to re-fetch plan ${planId} after location add`);
    deleteTravelPlan(planId);
    return;
  }

  const currentParentVersion = planAfterLocationAdd.version;

  // 5.1a. Успішне оновлення локації з актуальною parent_version (name обов'язковий)
  const updatedLocation = updateLocation(location.id, {
    ...locationData,
    name: 'Updated Smoke Test Location',
    notes: 'Updated via k6 smoke test',
    parent_version: currentParentVersion,
  });

  if (!updatedLocation || updatedLocation.conflict) {
    console.error(`❌ Failed to update location ${location.id} with valid parent_version=${currentParentVersion}`);
    deleteTravelPlan(planId);
    return;
  }

  // 5.1b. Спроба оновити локацію зі старою parent_version має повернути 409 Conflict
  const staleLocationUpdate = updateLocation(location.id, {
    ...locationData,
    name: 'Stale Smoke Test Location',
    parent_version: currentParentVersion,
  });

  if (!staleLocationUpdate || !staleLocationUpdate.conflict) {
    console.error(`❌ Expected 409 Conflict for stale parent_version=${currentParentVersion} on location update`);
    deleteTravelPlan(planId);
    return;
  }

  // 5.1c. Спроба видалити локацію зі старою parent_version має повернути 409 Conflict
  const staleLocationDelete = deleteLocation(location.id, currentParentVersion);

  if (!staleLocationDelete || !staleLocationDelete.conflict) {
    console.error(`❌ Expected 409 Conflict for stale parent_version=${currentParentVersion} on location delete`);
    deleteTravelPlan(planId);
    return;
  }

  // 5.1d. Успішне видалення локації з актуальною parent_version (після PUT вона збільшилась на 1)
  const validDeleteVersion = currentParentVersion + 1;
  const locationDeleted = deleteLocation(location.id, validDeleteVersion);

  if (locationDeleted !== true) {
    console.error(`❌ Failed to delete location ${location.id} with parent_version=${validDeleteVersion}`);
    deleteTravelPlan(planId);
    return;
  }

  console.debug(`✓ Location optimistic locking (update & delete) verified for ${location.id}`);

  thinkTime(1, 1.5);

  // --------------------------------------------------
  // 6. ОНОВЛЕННЯ TRAVEL PLAN
  // --------------------------------------------------
  console.debug(`🔄 Re-fetching plan ${planId} to get the latest version...`);
  const planBeforeUpdate = getTravelPlan(planId);

  if (!planBeforeUpdate) {
    console.error(`❌ Failed to re-fetch plan ${planId} before update`);
    deleteTravelPlan(planId);
    return;
  }

  console.debug(`✓ Got updated version: ${planBeforeUpdate.version}`);

  const updateData = {
    ...planData,
    title: 'Updated Smoke Test Plan',
    version: planBeforeUpdate.version,
  };

  const updated = updateTravelPlan(planId, updateData);

  if (!updated || updated.conflict) {
    console.error('❌ Failed to update travel plan');
    deleteTravelPlan(planId);
    return;
  }

  console.debug(`✓ Updated plan: ${planId}`);

  thinkTime(1, 1.5);

  // --------------------------------------------------
  // 7. ВИДАЛЕННЯ TRAVEL PLAN
  // --------------------------------------------------
  const deleted = deleteTravelPlan(planId);

  if (!deleted) {
    console.error('❌ Failed to delete travel plan');
    return;
  }

  console.debug(`✓ Deleted plan: ${planId}`);

  thinkTime(1, 1.5);

  // --------------------------------------------------
  // 8. ПЕРЕВІРКА ВИДАЛЕННЯ
  // --------------------------------------------------
  const isDeleted = verifyPlanDeleted(planId);

  if (!isDeleted) {
    console.error(`❌ Plan ${planId} was not properly deleted`);
  }

  sleep(1);
}

// ============================================================================
// SETUP & TEARDOWN
// ============================================================================

export function setup() {
  console.log('='.repeat(80));
  console.log('🔥 SMOKE TEST - Basic Functionality Check');
  console.log('='.repeat(80));
  console.log('Target: 5 concurrent users (minimal load)');
  console.log('Duration: ~20 seconds');
  console.log('Purpose: Verify API & Optimistic Locking before heavy load testing');
  console.log('');
  console.log('Testing:');
  console.log('  ✓ Health check');
  console.log('  ✓ List travel plans');
  console.log('  ✓ Create travel plan');
  console.log('  ✓ Read travel plan');
  console.log('  ✓ Add location (with parent_version)');
  console.log('  ✓ Update & delete location (200/204 + 409 conflict checks)');
  console.log('  ✓ Update travel plan');
  console.log('  ✓ Delete travel plan');
  console.log('='.repeat(80));
  console.log('');
}

export function teardown(data) {
  console.log('');
  console.log('='.repeat(80));
  console.log('🔥 SMOKE TEST COMPLETED');
  console.log('='.repeat(80));
  console.log('');
  console.log('Next steps:');
  console.log('  ✓ If all checks passed → commit baseline & proceed with load testing');
  console.log('  ✗ If checks failed → fix issues before load testing');
  console.log('='.repeat(80));
}