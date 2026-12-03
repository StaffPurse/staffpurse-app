// ignore_for_file: deprecated_member_use, unused_import, avoid_print, use_build_context_synchronously, unnecessary_brace_in_string_interps
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../services/card_service.dart';
import '../services/user_facing_error.dart';

class CardIssuanceScreen extends StatefulWidget {
  final String businessId;
  final String staffName;

  const CardIssuanceScreen({
    super.key,
    required this.businessId,
    this.staffName = '',
  });

  @override
  State<CardIssuanceScreen> createState() => _CardIssuanceScreenState();
}

class _CardIssuanceScreenState extends State<CardIssuanceScreen> {
  final _formKey = GlobalKey<FormState>();
  final _cardService = CardService();

  final _staffNameCtrl = TextEditingController();
  final _staffPhoneCtrl = TextEditingController(text: '+234');

  bool _isLoading = false;

  @override
  void initState() {
    super.initState();
    if (widget.staffName.isNotEmpty) {
      _staffNameCtrl.text = widget.staffName;
    }
  }

  Future<void> _createAccount() async {
    if (!_formKey.currentState!.validate()) return;

    setState(() => _isLoading = true);

    try {
      await _cardService.addStaffAndCreateAccount(
        businessId: widget.businessId,
        staffName: _staffNameCtrl.text,
        staffPhone: _staffPhoneCtrl.text.replaceAll(' ', ''),
      );

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Staff account created successfully!')),
        );
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(userFacingError(e)), backgroundColor: Colors.red),
        );
      }
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Add Staff Member')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Form(
          key: _formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextFormField(
                controller: _staffNameCtrl,
                decoration: const InputDecoration(labelText: 'Staff Name'),
                validator: (v) => (v == null || v.trim().isEmpty) ? 'Staff name is required' : null,
              ),
              const SizedBox(height: 16),
              TextFormField(
                controller: _staffPhoneCtrl,
                decoration: const InputDecoration(labelText: 'Staff Phone'),
                keyboardType: TextInputType.phone,
                validator: (v) {
                  final t = (v ?? '').replaceAll(' ', '');
                  if (t.isEmpty) return 'Phone number is required';
                  if (!RegExp(r'^\+234\d{10}$').hasMatch(t)) {
                    return 'Enter as +234 followed by 10 digits';
                  }
                  return null;
                },
              ),
              const SizedBox(height: 32),
              ElevatedButton(
                onPressed: _isLoading ? null : _createAccount,
                child: _isLoading
                    ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                    : const Text('Create Stellar Account'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
