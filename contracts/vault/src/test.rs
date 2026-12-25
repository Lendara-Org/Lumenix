use soroban_sdk::{testutils::Address as _, Address, Env};

use crate::{Vault, VaultClient};

#[test]
fn records_the_owner_that_signed_the_deployment() {
    let env = Env::default();
    env.mock_all_auths();
    let owner = Address::generate(&env);

    let vault = env.register(Vault, (&owner,));

    assert_eq!(env.auths()[0].0, owner);
    assert_eq!(VaultClient::new(&env, &vault).owner(), owner);
}
