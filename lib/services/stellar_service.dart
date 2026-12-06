import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:stellar_flutter_sdk/stellar_flutter_sdk.dart';

class StellarService {
  static const String horizonUrl = 'https://horizon-testnet.stellar.org';
  static const String friendbotUrl = 'https://friendbot.stellar.org';

  final String network;

  StellarService({this.network = 'testnet'});

  /// Generate a new Stellar keypair
  KeyPair generateKeypair() {
    return KeyPair.random();
  }

  /// Fund an account via Friendbot (testnet only)
  Future<bool> fundAccount(String publicKey) async {
    if (network != 'testnet') {
      throw Exception('Friendbot only available on testnet');
    }
    final response = await http.get(Uri.parse('$friendbotUrl?addr=$publicKey'));
    return response.statusCode == 200;
  }

  /// Get account balance
  Future<double> getBalance(String publicKey) async {
    final response = await http.get(Uri.parse('$horizonUrl/accounts/$publicKey'));
    if (response.statusCode != 200) {
      throw Exception('Account not found: $publicKey');
    }
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    final balances = data['balances'] as List;
    for (final b in balances) {
      if (b['asset_type'] == 'native') {
        return double.parse(b['balance']);
      }
    }
    return 0.0;
  }

  /// Send a payment from one account to another
  Future<String> sendPayment({
    required String sourceSecret,
    required String destinationPublicKey,
    required String amount,
    String assetCode = 'XLM',
  }) async {
    final sourceKeyPair = KeyPair.fromSecretSeed(sourceSecret);
    final sourceAccount = await _loadAccount(sourceKeyPair.accountId);

    final transaction = TransactionBuilder(sourceAccount)
        .addOperation(
          PaymentOperationBuilder(destinationPublicKey, Asset.NATIVE, amount)
              .build(),
        )
        .build();

    transaction.sign(sourceKeyPair, Network.TESTNET);

    final response = await http.post(
      Uri.parse('$horizonUrl/transactions'),
      body: {'tx': transaction.toEnvelopeXdrBase64()},
    );

    if (response.statusCode != 200) {
      throw Exception('Payment failed: ${response.body}');
    }

    final data = jsonDecode(response.body) as Map<String, dynamic>;
    return data['hash'] as String;
  }

  /// Query payments for an account
  Future<List<Map<String, dynamic>>> getPayments(String publicKey, {int limit = 100}) async {
    final response = await http.get(
      Uri.parse('$horizonUrl/accounts/$publicKey/payments?limit=$limit&order=desc'),
    );
    if (response.statusCode != 200) {
      throw Exception('Failed to fetch payments: ${response.body}');
    }
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    final embedded = data['_embedded'] as Map<String, dynamic>;
    return (embedded['records'] as List).cast<Map<String, dynamic>>();
  }

  Future<Account> _loadAccount(String accountId) async {
    final response = await http.get(Uri.parse('$horizonUrl/accounts/$accountId'));
    if (response.statusCode != 200) {
      throw Exception('Account not found: $accountId');
    }
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    return Account.fromAccountId(accountId, BigInt.parse(data['sequence'] as String));
  }
}