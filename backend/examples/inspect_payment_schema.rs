//! Read-only compatibility check. Never seeds, updates validators, or writes records.
use mongodb::{bson::doc, options::{ClientOptions, ResolverConfig}, Client};

#[tokio::main]
async fn main(){
    let path=std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(".env");
    dotenvy::from_path(path).expect("Local connection configuration unavailable");
    let uri=std::env::var("MONGODB_URI").expect("Local MongoDB connection missing");
    let name=std::env::var("MONGODB_DB").unwrap_or_else(|_|"rcms_db".into());
    let options=ClientOptions::parse(&uri).resolver_config(ResolverConfig::google()).await
        .unwrap_or_else(|_|panic!("Cannot resolve configured MongoDB connection"));
    let client=Client::with_options(options).unwrap_or_else(|_|panic!("Cannot configure MongoDB client"));
    if std::env::args().any(|a|a=="--counts"){
        let db=client.database(&name);
        let mut names=db.list_collection_names().await.unwrap_or_else(|_|panic!("Cannot list collections for read-only counts"));
        names.sort();
        let mut counts=serde_json::Map::new();
        for collection in names{
            let count=db.collection::<mongodb::bson::Document>(&collection).count_documents(doc!{}).await
                .unwrap_or_else(|_|panic!("Cannot read collection count"));
            counts.insert(collection,serde_json::json!(count));
        }
        println!("{}",serde_json::Value::Object(counts));
        return;
    }
    for collection in ["d8_phieu_dat_xe","d9_hop_dong_thue","payment_requests"]{
    let result=client.database(&name).run_command(doc!{"listCollections":1,"filter":{"name":collection}}).await
        .unwrap_or_else(|e|match *e.kind{mongodb::error::ErrorKind::Command(c)=>{
            let mut reason=c.message.replace(&uri,"[redacted connection]");
            if let Some(auth)=uri.split("://").nth(1).and_then(|s|s.split_once('@').map(|(a,_)|a)){
                for secret in auth.split(':').filter(|s|!s.is_empty()){reason=reason.replace(secret,"[redacted]");}
            }
            panic!("Schema metadata command failed: {} {} {}",c.code,c.code_name,reason)
        },_=>panic!("Cannot read collection metadata (connection or decoding failure)")});
    let rows=result.get_document("cursor").unwrap().get_array("firstBatch").unwrap();
    for row in rows.iter().filter_map(|r|r.as_document()){
        println!("{}",serde_json::json!({"collection":row.get_str("name").unwrap_or("unknown"),"options":row.get_document("options").ok()}));
    }
    }
}
