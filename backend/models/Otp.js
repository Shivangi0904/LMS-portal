const mongoose = require('mongoose');

const otpSchema = new mongoose.Schema({
  email: { type: String, required: true },
  otp: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, expires: 300 }, // Expires after 5 minutes (300 seconds)
  tempUserData: {
    name: { type: String, required: true },
    password: { type: String, required: true },
    role: { type: String, enum: ['student', 'faculty'], required: true }
  }
});

module.exports = mongoose.model('Otp', otpSchema);
