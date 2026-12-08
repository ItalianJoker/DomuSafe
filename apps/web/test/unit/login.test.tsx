/** @vitest-environment happy-dom */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DomusafeApi } from '../../src/lib/api.js';
import type { SessionClient } from '../../src/lib/session.js';
import { createAppRouter } from '../../src/router.js';

const session: SessionClient = {
  signIn: () => Promise.resolve({ status: 'error', reason: 'generic' }),
  signUp: () => Promise.resolve({ status: 'error', reason: 'generic' }),
  verifyCode: () => Promise.resolve({ status: 'error', reason: 'generic' }),
  signInWithProvider: () => Promise.resolve({ status: 'error', reason: 'generic' }),
  linkProvider: () => Promise.resolve({ status: 'error', reason: 'generic' }),
  listLinkedAccounts: () => Promise.resolve([]),
  signOut: () => Promise.resolve(),
};

describe('access screen', () => {
  it('shows the Italian sign-in form', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const api = unusedApi({
      getMe: () => Promise.resolve(null),
      listAuthProviders: () => Promise.resolve({ providers: [] }),
    });
    const router = createAppRouter(
      { queryClient, api, session },
      createMemoryHistory({ initialEntries: ['/accesso'] }),
    );
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Accedi' })).toBeTruthy();
    expect(screen.getByLabelText('Indirizzo di posta')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Automatico' })).toBeTruthy();
  });

  it('offers external account access when providers are configured', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const api = unusedApi({
      getMe: () => Promise.resolve(null),
      listAuthProviders: () =>
        Promise.resolve({
          providers: [
            { id: 'google', kind: 'google' },
            { id: 'openid', kind: 'openid' },
          ],
        }),
    });
    const router = createAppRouter(
      { queryClient, api, session },
      createMemoryHistory({ initialEntries: ['/accesso'] }),
    );
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('button', { name: 'Continua con Google' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Accesso con account esterno' })).toBeTruthy();
    expect(screen.getByText('Puoi anche entrare con un account esterno.')).toBeTruthy();
  });
});

function unusedApi(partial: Partial<DomusafeApi>): DomusafeApi {
  const fail = (): Promise<never> => Promise.reject(new Error('not used'));
  return {
    listAuthProviders: fail,
    getMe: fail,
    updateProfile: fail,
    listNews: fail,
    markNewsRead: fail,
    listNotifications: fail,
    markNotificationRead: fail,
    markAllNotificationsRead: fail,
    listNotificationPreferences: fail,
    updateNotificationPreferences: fail,
    createPushSubscription: fail,
    deletePushSubscription: fail,
    listFamilies: fail,
    getFamily: fail,
    createFamily: fail,
    updateFamily: fail,
    listHouses: fail,
    createHouse: fail,
    updateHouse: fail,
    listMembers: fail,
    listInvitations: fail,
    createInvitation: fail,
    revokeInvitation: fail,
    getPublicInvitation: fail,
    acceptInvitation: fail,
    getGuestView: fail,
    previewGuestView: fail,
    listGuideEntries: fail,
    createGuideEntry: fail,
    updateGuideEntry: fail,
    listShutoffs: fail,
    createShutoff: fail,
    updateShutoff: fail,
    listWaste: fail,
    createWaste: fail,
    updateWaste: fail,
    deleteWaste: fail,
    listContacts: fail,
    createContact: fail,
    updateContact: fail,
    listUtilities: fail,
    createUtility: fail,
    updateUtility: fail,
    listUtilityTemplates: fail,
    createUtilityTemplate: fail,
    updateUtilityTemplate: fail,
    listUtilityBills: fail,
    createUtilityBill: fail,
    updateUtilityBill: fail,
    listMaintenance: fail,
    createMaintenance: fail,
    updateMaintenance: fail,
    listRooms: fail,
    createRoom: fail,
    updateRoom: fail,
    deleteRoom: fail,
    listStorageUnits: fail,
    createStorageUnit: fail,
    updateStorageUnit: fail,
    deleteStorageUnit: fail,
    listInventoryItems: fail,
    createInventoryItem: fail,
    updateInventoryItem: fail,
    deleteInventoryItem: fail,
    searchInventory: fail,
    searchInventoryFiltered: fail,
    listSavedFilters: fail,
    createSavedFilter: fail,
    updateSavedFilter: fail,
    deleteSavedFilter: fail,
    listResidents: fail,
    createResident: fail,
    updateResident: fail,
    getRescue: fail,
    putRescue: fail,
    getRescueSheet: fail,
    getAbout: fail,
    putAbout: fail,
    listVitals: fail,
    createVital: fail,
    deleteVital: fail,
    listHandovers: fail,
    createHandover: fail,
    acknowledgeHandover: fail,
    deleteHandover: fail,
    listRelationships: fail,
    createRelationship: fail,
    updateRelationship: fail,
    deleteRelationship: fail,
    listChores: fail,
    createChore: fail,
    completeChore: fail,
    listChoreCompletions: fail,
    approveChoreCompletion: fail,
    rejectChoreCompletion: fail,
    getPoints: fail,
    listRewards: fail,
    createReward: fail,
    requestRewardRedemption: fail,
    listRedemptions: fail,
    approveRedemption: fail,
    rejectRedemption: fail,
    listRecipes: fail,
    createRecipe: fail,
    updateRecipe: fail,
    deleteRecipe: fail,
    importRecipe: fail,
    listStores: fail,
    createStore: fail,
    updateStore: fail,
    deleteStore: fail,
    listShoppingLists: fail,
    createShoppingList: fail,
    updateShoppingList: fail,
    deleteShoppingList: fail,
    listShoppingItems: fail,
    createShoppingItem: fail,
    updateShoppingItem: fail,
    checkShoppingItem: fail,
    deleteShoppingItem: fail,
    listMealPlan: fail,
    createMealPlanEntry: fail,
    updateMealPlanEntry: fail,
    deleteMealPlanEntry: fail,
    listPantryItems: fail,
    createPantryItem: fail,
    updatePantryItem: fail,
    deletePantryItem: fail,
    getBarcodeProduct: fail,
    upsertBarcodeProduct: fail,
    listFinanceAccounts: fail,
    createFinanceAccount: fail,
    listFinanceTransactions: fail,
    createFinanceTransaction: fail,
    putFinanceSplits: fail,
    listFinanceBudgets: fail,
    createFinanceBudget: fail,
    listFinanceSavingsGoals: fail,
    createFinanceSavingsGoal: fail,
    listFinanceRecurring: fail,
    createFinanceRecurring: fail,
    getFinanceReport: fail,
    listPublications: fail,
    ensurePublication: fail,
    revokePublication: fail,
    listPublicationReadings: fail,
    getBranding: fail,
    getBillingStatus: fail,
    startBillingTrial: fail,
    putBranding: fail,
    getPublicHousePage: fail,
    getPublicRescueSheet: fail,
    listPets: fail,
    createPet: fail,
    listPhoneLines: fail,
    createPhoneLine: fail,
    listSubscriptions: fail,
    createSubscription: fail,
    listVehicles: fail,
    createVehicle: fail,
    listBankAccounts: fail,
    createBankAccount: fail,
    listTax: fail,
    generateTax: fail,
    updateTaxItem: fail,
    listSuccession: fail,
    prepareSuccession: fail,
    createSuccessionItem: fail,
    updateSuccessionItem: fail,
    deleteSuccessionItem: fail,
    listAuditEvents: fail,
    listRevisions: fail,
    restoreRevision: fail,
    listDeadlines: fail,
    getExportCatalog: fail,
    listExportRecords: fail,
    getCalendarBoard: fail,
    exportCalendar: fail,
    createCalendarEvent: fail,
    listTimetableSlots: fail,
    createTimetableSlot: fail,
    listAutomationConnections: fail,
    createAutomationConnection: fail,
    testAutomationConnection: fail,
    refreshAutomationDevices: fail,
    listAutomationDevices: fail,
    listAutomationZones: fail,
    createAutomationZone: fail,
    updateAutomationZone: fail,
    listAutomationLockCodes: fail,
    issueAutomationLockCode: fail,
    ...partial,
  };
}
