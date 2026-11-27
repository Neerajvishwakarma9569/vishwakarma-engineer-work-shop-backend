import mongoose from 'mongoose';

export default async function connectDB() {
  try {
    if (!process.env.MONGO_URI) {
      throw new Error('MONGO_URI is missing from backend/.env.');
    }
    await mongoose.connect(process.env.MONGO_URI);
    console.log(`MongoDB connected: ${mongoose.connection.host}`);
  } catch (error) {
    console.error('MongoDB connection failed:', error.message);
    if (error.name === 'MongooseServerSelectionError') {
      console.error(
        'For MongoDB Atlas, add this computer/server public IP to Security > Network Access > IP Access List, then restart the backend.'
      );
      console.error('Also verify that MONGO_URI in backend/.env is correct.');
    }
    process.exit(1);
  }
}
