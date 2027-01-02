package com.example.traveler_api.sharding;

import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.UUID;
import java.util.function.Supplier;

@Component
public class ShardExecutor {

    private final ShardRouter shardRouter;
    private final TransactionTemplate writeTxTemplate;
    private final TransactionTemplate readOnlyTxTemplate;

    public ShardExecutor(ShardRouter shardRouter, PlatformTransactionManager transactionManager) {
        this.shardRouter = shardRouter;
        this.writeTxTemplate = new TransactionTemplate(transactionManager);
        this.readOnlyTxTemplate = new TransactionTemplate(transactionManager);
        this.readOnlyTxTemplate.setReadOnly(true);
    }

    public <T> T executeForPlan(UUID travelPlanId, boolean readOnly, Supplier<T> action) {
        return executeOnShard(shardRouter.resolveShardId(travelPlanId), readOnly, action);
    }

    public <T> T executeOnShard(String shardId, boolean readOnly, Supplier<T> action) {
        ShardContext.setCurrentShard(shardId);
        try {
            TransactionTemplate tx = readOnly ? readOnlyTxTemplate : writeTxTemplate;
            return tx.execute(status -> action.get());
        } finally {
            ShardContext.clear();
        }
    }
}