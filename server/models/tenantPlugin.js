const { AsyncLocalStorage } = require('node:async_hooks');

const tenantStorage = new AsyncLocalStorage();

function getTenantContext() {
  return tenantStorage.getStore() || null;
}

function tenantPlugin(schema) {
  const queryHooks = [
    'find',
    'findOne',
    'findOneAndUpdate',
    'findOneAndDelete',
    'updateOne',
    'updateMany',
    'deleteOne',
    'deleteMany',
    'countDocuments'
  ];

  queryHooks.forEach((hook) => {
    schema.pre(hook, function () {
      const ctx = getTenantContext();
      if (!ctx || ctx.bypassTenant) return;
      if (ctx.companyId) {
        this.where({ companyId: ctx.companyId });
      }
    });
  });

  schema.pre('validate', function () {
    const ctx = getTenantContext();
    if (!ctx || ctx.bypassTenant) return;
    if (ctx.companyId) {
      this.companyId = ctx.companyId;
    }
  });
}

module.exports = {
  tenantStorage,
  getTenantContext,
  tenantPlugin
};

