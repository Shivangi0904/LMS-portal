const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['student', 'faculty'], required: true },
  isVerified: { type: Boolean, default: function() { return this.role === 'faculty'; } },
  otp: { type: String },
  googleDrive: {
    connected: { type: Boolean, default: false },
    accessToken: { type: String },
    refreshToken: { type: String },
    folderId: { type: String },
    connectedAt: { type: Date }
  },
  oneDrive: {
    connected: { type: Boolean, default: false },
    accessToken: { type: String },
    refreshToken: { type: String },
    connectedAt: { type: Date }
  },
  selectedStorage: {
    type: String,
    enum: ['google', 'onedrive'],
    default: 'google'
  }
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
